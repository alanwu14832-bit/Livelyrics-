// 音樂祭看板 (round 43) on a stored song: POST /api/projects/[id]/poster, the scene step and 看成品 of a
// poster song as the pipeline and the review job run them, and an adopted direction.

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/projects/[id]/poster/route";
import { PATCH } from "@/app/api/projects/[id]/route";
import { planHash } from "@/lib/plan-hash";
import type { Poster } from "@/lib/poster/spec";
import type { DesignPlan, Project } from "@/lib/types";
import { selectForProject } from "./directions";
import * as designer from "./designer";
import { offlineDesign } from "./designer/offline";
import { demoInput } from "./designer/testing/fixtures";
import { fakeTransport, message, text } from "./designer/testing/fake-claude";
import { runPipeline } from "./pipeline";
import { createProject, getProject, listRecentLooks, updateProject } from "./storage";
import { reviewStamp, runVisualReview, visualReviewStatus } from "./visual-review";

const input = demoInput();
const base = offlineDesign(input);
const bare: DesignPlan = { ...base, poster: undefined };
const worn: Poster = { on: true, style: "print", inks: "ember", subject: "tram", glyph: "歌", vary: 3 };
const NOW = new Date();

let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), "livelyrics-poster-"));
  vi.stubEnv("LIVELYRICS_DATA_DIR", root);
  vi.stubEnv("LIVELYRICS_STORAGE", "local");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("LIVELYRICS_PASSWORD", "");
  vi.stubEnv("LIVELYRICS_VISUAL_REVIEW", "");
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "");
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await fs.rm(root, { recursive: true, force: true });
});

async function makeSong(plan: DesignPlan | null = bare): Promise<Project> {
  const tempPath = path.join(root, `audio-${Math.random()}.part`);
  await fs.writeFile(tempPath, "mock audio");
  const project = await createProject({ meta: input.meta, analysis: input.analysis, audio: { tempPath, ext: "wav" } });
  return updateProject(project.id, (p) => {
    p.lyrics = input.lyrics;
    if (plan) p.plan = plan;
    p.status = "ready";
  });
}
const post = (id: string, body?: unknown) =>
  POST(new Request(`http://localhost/api/projects/${id}/poster`, { method: "POST", headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) }), { params: Promise.resolve({ id }) });
const projectOf = async (r: Response) => ((await r.json()) as { project: Project }).project;

describe("POST /api/projects/[id]/poster", () => {
  it("lays a poster over an old design, which stays as it was; saved, with a card in its inks", async () => {
    const song = await makeSong();
    expect((await getProject(song.id))!.plan!.poster).toBeUndefined();
    const r = await post(song.id);
    expect(r.status).toBe(200);
    const project = await projectOf(r);
    expect(project.plan!.poster).toMatchObject({ on: true });
    expect({ ...project.plan, poster: undefined }).toEqual({ ...song.plan, poster: undefined });
    const saved = (await getProject(song.id))!;
    expect(saved.plan!.poster).toEqual(project.plan!.poster);
    expect(saved.thumb).toMatchObject({ kind: "frame", plan: planHash(saved.plan) });
    // the library's next songs know what this one wears
    expect((await listRecentLooks())[0]).toMatchObject({ poster: saved.plan!.poster!.style, inks: saved.plan!.poster!.inks });
  });

  it("the same song gets the same one, a salt another; it is shown even where new posters start switched off", async () => {
    vi.stubEnv("LIVELYRICS_POSTER", "off");
    const song = await makeSong({ ...bare, poster: { ...worn, on: false } });
    const first = (await projectOf(await post(song.id, {}))).plan!.poster!;
    const again = (await projectOf(await post(song.id, { salt: 0 }))).plan!.poster!;
    const other = (await projectOf(await post(song.id, { salt: 1 }))).plan!.poster!;
    expect(first.on).toBe(true);
    expect(again).toEqual(first);
    expect(other.style).not.toBe(first.style);
  });

  it("answers in Chinese when it cannot: a bad body, no song, no design, a run in progress", async () => {
    const song = await makeSong();
    for (const body of [{ salt: -1 }, { salt: 1.5 }, { salt: "2" }, { salt: 1e6 }, [], "{", "null"]) expect((await post(song.id, body)).status, JSON.stringify(body)).toBe(400);
    expect((await post("p-does-not-exist", {})).status).toBe(404);
    expect((await post("../etc", {})).status).toBe(400);
    const empty = await makeSong(null);
    const r = await post(empty.id, {});
    expect(r.status).toBe(409);
    expect(((await r.json()) as { error: string }).error).toContain("還沒有設計方案");
    expect((await getProject(song.id))!.plan!.poster).toBeUndefined();
  });
});

describe("the pipeline", () => {
  it("a design run gives the song a poster; 「重新產生畫面」 keeps it with another arrangement; off stays off", async () => {
    const song = await makeSong(null);
    await runPipeline(song.id, { steps: ["design", "scene"], free: true }).run.finished;
    const designed = (await getProject(song.id))!;
    expect(designed.plan!.poster).toMatchObject({ on: true });
    await runPipeline(song.id, { steps: ["scene"], free: true }).run.finished;
    const redrawn = (await getProject(song.id))!.plan!;
    expect(redrawn.poster).toMatchObject({ on: true, style: designed.plan!.poster!.style, inks: designed.plan!.poster!.inks, vary: (designed.plan!.poster!.vary + 1) % 1000 });
    await updateProject(song.id, (p) => {
      p.plan = { ...p.plan!, poster: { ...p.plan!.poster!, on: false } };
    });
    await runPipeline(song.id, { steps: ["design"], free: true }).run.finished;
    expect((await getProject(song.id))!.plan!.poster!.on).toBe(false);
  }, 30_000);

  it("saves what the scene step decided, with the operator's switch as it is by then; a step that is not needed is skipped", async () => {
    vi.spyOn(designer, "isClaudeConfigured").mockReturnValue(true);
    const song = await makeSong({ ...bare, poster: worn });
    const step = vi.spyOn(designer, "designSceneProgram").mockImplementation(async (_req, plan) => {
      await updateProject(song.id, (p) => {
        p.plan = { ...p.plan!, poster: { ...worn, on: false } };
      });
      return { program: plan.sceneProgram!, engine: "claude", model: "m1", poster: { ...worn, style: "labels", subject: "own" } };
    });
    await runPipeline(song.id, { steps: ["scene"] }).run.finished;
    expect((await getProject(song.id))!.plan!.poster).toEqual({ ...worn, style: "labels", subject: "own", on: false });
    expect(step.mock.calls[0][4]).toMatchObject({ redraw: true });
    step.mockRestore();
    // no picture on this style: nothing is asked (the key is a dummy, and no call is made), nothing is written
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    const letters = await makeSong({ ...bare, poster: { ...worn, style: "billboard" } });
    const ask = vi.spyOn(designer, "designSong").mockImplementation(async () => letters.plan!);
    const messages: string[] = [];
    const run = runPipeline(letters.id, { steps: ["design", "scene"] });
    run.subscribe((e) => {
      if (e.type === "step" && e.step === "scene" && e.message) messages.push(`${e.status} ${e.message}`);
    });
    await run.run.finished;
    ask.mockRestore();
    expect(messages).toEqual(["skipped 略過：「滿版大字」只有字和形狀，不需要另外做畫面"]);
    expect((await getProject(letters.id))!.plan).toEqual(letters.plan);
  });
});

describe("an adopted direction", () => {
  it("brings its poster; one from before there were posters gets its own; the song's switch decides whether it shows", async () => {
    const song = await makeSong({ ...bare, poster: { ...worn, on: false } });
    const set = await designer.proposeDirections({ ...input, research: null }, {}, { configured: false });
    await updateProject(song.id, (p) => {
      p.directions = { ...set, directions: set.directions.map((d, i) => (i === 1 ? { ...d, plan: { ...d.plan, poster: undefined } } : d)) };
    });
    const [a, b] = set.directions;
    expect((await selectForProject(song.id, a.id)).plan!.poster).toEqual({ ...a.plan.poster, on: false });
    await updateProject(song.id, (p) => {
      p.plan = { ...p.plan!, poster: { ...p.plan!.poster!, on: true } };
    });
    expect((await selectForProject(song.id, b.id)).plan!.poster).toMatchObject({ on: true });
  });
});

describe("PATCH { poster }", () => {
  const patch = (id: string, body: unknown) => PATCH(new Request(`http://localhost/api/projects/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
  it("changes the poster alone: what another window saved in the plan meanwhile stays", async () => {
    const song = await makeSong({ ...bare, poster: worn });
    // the console renamed a section after the design overview had loaded the song
    await updateProject(song.id, (p) => {
      p.plan = { ...p.plan!, sections: p.plan!.sections.map((s, i) => (i ? s : { ...s, label: "開場" })) };
    });
    const r = await patch(song.id, { poster: { ...worn, inks: "teal" } });
    expect(r.status).toBe(200);
    const saved = (await getProject(song.id))!;
    expect(saved.plan!.poster).toEqual({ ...worn, inks: "teal" });
    expect(saved.plan!.sections[0].label).toBe("開場");
  });
  it("refuses what is no poster, and a song without a design", async () => {
    const song = await makeSong();
    for (const poster of [null, "print", { style: "disco" }]) expect((await patch(song.id, { poster })).status).toBe(400);
    expect((await patch((await makeSong(null)).id, { poster: worn })).status).toBe(409);
  });
});

describe("看成品 of a stored poster song", () => {
  const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(120, 7)]).toString("base64");
  const deps = (body: unknown) => ({ transport: fakeTransport([message([text(JSON.stringify(body))], "end_turn", { model: "m1" })]), configured: true, model: "m1", now: () => NOW });
  const request = (p: Project, manual = false) => {
    const s = visualReviewStatus(p, { configured: true });
    return { stamp: s.stamp, manual, frames: s.frames.map((f) => ({ state: f.state, sectionId: f.sectionId, data: JPEG })) };
  };
  const claudeSong = async (poster: Poster = worn) => {
    const song = await makeSong({ ...bare, poster });
    return updateProject(song.id, (p) => {
      p.planSource = { engine: "claude", model: "m1", at: NOW.toISOString() };
    });
  };

  it("is due once for a poster Claude just designed, whoever drew the picture underneath", async () => {
    const song = await claudeSong();
    expect(song.plan!.sceneProgram!.engine).toBe("offline");
    expect(visualReviewStatus(song, { configured: true })).toMatchObject({ eligible: true, auto: true });
    const off = await updateProject(song.id, (p) => {
      p.plan = { ...p.plan!, poster: { ...worn, on: false } };
    });
    expect(visualReviewStatus(off, { configured: true })).toMatchObject({ eligible: false, blocked: expect.stringContaining("離線作曲器") });
    // the offline designer's: the button may ask, nothing is paid on its own; nor for an old one
    const own = await makeSong({ ...bare, poster: worn });
    expect(visualReviewStatus(own, { configured: true })).toMatchObject({ eligible: true, auto: false });
    expect(visualReviewStatus(song, { configured: true, now: NOW.getTime() + 25 * 60 * 60_000 }).auto).toBe(false);
  });

  it("saves the changed poster, leaves the program alone, and does not come back for it", async () => {
    const song = await claudeSong();
    const saved = await runVisualReview(song.id, request(song), deps({ seen: "", verdict: "revise", notes: "換成海與珊瑚。", poster: { style: "print", inks: "teal", subject: "tram", vary: 9 } }));
    expect(saved.plan!.poster).toEqual({ ...worn, inks: "teal", vary: 9 });
    expect(saved.plan!.sceneProgram!.source).toBe(song.plan!.sceneProgram!.source);
    expect(saved.plan!.sceneProgram!.review).toMatchObject({ verdict: "revised", notes: "換成海與珊瑚。" });
    expect(visualReviewStatus(saved, { configured: true })).toMatchObject({ eligible: true, auto: false, running: false });
    expect(saved.thumb).toMatchObject({ plan: planHash(saved.plan) });
  });

  it("frames of another poster are refused, and a poster changed meanwhile is kept", async () => {
    const song = await claudeSong();
    const program = song.plan!.sceneProgram!;
    expect(reviewStamp(program, worn)).not.toBe(reviewStamp(program, { ...worn, inks: "teal" }));
    expect(reviewStamp(program, worn)).not.toBe(reviewStamp(program));
    const before = request(song);
    const changed = await updateProject(song.id, (p) => {
      p.plan = { ...p.plan!, poster: { ...worn, inks: "moss" } };
    });
    await expect(runVisualReview(song.id, before, deps({}))).rejects.toMatchObject({ status: 409 });
    const d = deps({ seen: "", verdict: "revise", notes: "", poster: { style: "wave", inks: "teal", subject: "none", vary: 1 } });
    const stream = d.transport.stream;
    d.transport.stream = async (...args) => {
      await updateProject(song.id, (p) => {
        p.plan = { ...p.plan!, poster: { ...worn, inks: "taxi" } };
      });
      return stream(...args);
    };
    await expect(runVisualReview(song.id, request(changed), d)).rejects.toMatchObject({ status: 409 });
    const after = (await getProject(song.id))!;
    expect(after.plan!.poster).toEqual({ ...worn, inks: "taxi" });
    // the turn was paid for: whatever the operator picks next, no other look starts on its own
    expect(visualReviewStatus(after, { configured: true })).toMatchObject({ eligible: true, auto: false });
    for (const poster of [{ ...worn, vary: 77 }, { ...worn, style: "collage" as const }, worn]) {
      const next = await updateProject(song.id, (p) => {
        p.plan = { ...p.plan!, poster };
      });
      expect(visualReviewStatus(next, { configured: true }).auto).toBe(false);
    }
  });
});
