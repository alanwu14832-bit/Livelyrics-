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
import { normalizeSceneProgram } from "@/lib/stage/program/model";
import { composeSculptureProgram } from "@/lib/stage/sculpture/compose";
import type { DesignPlan, Project, SceneProgram } from "@/lib/types";
import { selectForProject, undoForProject } from "./directions";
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
const projectOf = async (r: Response) => {
  const body = (await r.json()) as Project | { project: Project };
  return "project" in body ? body.project : body;
};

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

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(120, 7)]).toString("base64");
const patchSong = (id: string, body: unknown) => PATCH(new Request(`http://localhost/api/projects/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const stored = async (id: string) => (await getProject(id))!;
const auto = (p: Project, now?: number) => visualReviewStatus(p, { configured: true, now }).auto;

/** Claude's design step on a stored song, through the pipeline: it answers `plan` and says so in the log. */
async function claudeDesigns(id: string, plan: DesignPlan, body: Parameters<typeof runPipeline>[1] = { steps: ["design"] }): Promise<Project> {
  vi.spyOn(designer, "isClaudeConfigured").mockReturnValue(true);
  const step = vi.spyOn(designer, "designSong").mockImplementation(async (_req, cb) => {
    cb?.onLog?.("設計完成（m1）：主視覺「x」，6 個段落、3 個操作提示");
    return plan;
  });
  await runPipeline(id, body).run.finished;
  step.mockRestore();
  return stored(id);
}
/** …and its scene step: the model it builds, and the poster it leaves. */
async function claudePaints(id: string, program: SceneProgram, poster?: Poster, body: Parameters<typeof runPipeline>[1] = { steps: ["scene"] }): Promise<Project> {
  vi.spyOn(designer, "isClaudeConfigured").mockReturnValue(true);
  const step = vi.spyOn(designer, "designSceneProgram").mockImplementation(async () => ({ program, engine: "claude" as const, model: "m1", ...(poster ? { poster } : {}) }));
  await runPipeline(id, body).run.finished;
  step.mockRestore();
  return stored(id);
}
/** A picture Claude wrote a moment ago (電影感). */
const written = (over: Partial<SceneProgram> = {}): SceneProgram => ({ ...base.sceneProgram!, engine: "claude", model: "m1", title: "Claude 的畫面", createdAt: NOW.toISOString(), ...over });
/** What a pick in 立體主角 or 雕塑畫面 lays on the plan (SculpturePanel.tsx, piece-model.ts). */
const picked = (now: SceneProgram, over: Partial<SceneProgram>): SceneProgram => ({ ...composeSculptureProgram({ model: "umbrella", sections: base.sections, seed: 7 })!, replaced: { ...now, replaced: undefined }, ...over });

describe("看成品 of a stored poster song", () => {
  const deps = (...answers: unknown[]) => ({ transport: fakeTransport(answers.map((body) => message([text(JSON.stringify(body))], "end_turn", { model: "m1" }))), configured: true, model: "m1", now: () => NOW });
  const keep = { seen: "字很大。", verdict: "keep", notes: "一眼就讀得到。", poster: null, program: null };
  const teal = { seen: "", verdict: "revise", notes: "換成海與珊瑚。", poster: { style: "print", inks: "teal", subject: "tram", vary: 9 } };
  const request = (p: Project, manual = false) => {
    const s = visualReviewStatus(p, { configured: true });
    return { stamp: s.stamp, manual, frames: s.frames.map((f) => ({ state: f.state, sectionId: f.sectionId, data: JPEG })) };
  };
  /** The operator does `act` while Claude is looking. */
  const during = (d: ReturnType<typeof deps>, act: () => Promise<unknown>) => {
    const stream = d.transport.stream;
    d.transport.stream = async (...args) => {
      await act();
      return stream(...args);
    };
    return d;
  };
  const claudeSong = async (plan: DesignPlan = { ...bare, poster: worn }) => claudeDesigns((await makeSong({ ...bare, poster: worn })).id, plan);

  it("is due once for a poster Claude chose in a run of this song, whoever drew the picture underneath", async () => {
    const song = await claudeSong();
    expect(song.plan!.sceneProgram!.engine).toBe("offline");
    expect(visualReviewStatus(song, { configured: true })).toMatchObject({ eligible: true, auto: true });
    expect(auto(song, Date.now() + 25 * 60 * 60_000)).toBe(false);
    // the button may always ask; nothing is paid on its own for the offline designer's, or for a date on the plan
    const own = await makeSong({ ...bare, poster: worn });
    const dated = await updateProject(own.id, (p) => {
      p.planSource = { engine: "claude", model: "m1", at: NOW.toISOString() };
    });
    expect(visualReviewStatus(dated, { configured: true })).toMatchObject({ eligible: true, auto: false });
    await expect(runVisualReview(own.id, request(dated), deps(keep))).rejects.toMatchObject({ status: 409, message: expect.stringContaining("請設計師看成品") });
  });

  it("adopting a direction, a press on 音樂祭看板 and an undo never start one, however new Claude's words are", async () => {
    const song = await makeSong({ ...bare, poster: worn });
    const set = await designer.proposeDirections({ ...input, research: null }, {}, { configured: false });
    await updateProject(song.id, (p) => {
      p.directions = { ...set, engine: "claude", directions: set.directions.map((d) => ({ ...d, engine: "claude" as const, model: "m1", createdAt: NOW.toISOString() })) };
    });
    // A, B, C, and A once more
    for (const d of [...set.directions, set.directions[0]]) expect(auto(await selectForProject(song.id, d.id)), d.letter).toBe(false);
    expect(auto(await undoForProject(song.id))).toBe(false);
    // …nor do they leave the last run's look standing
    await claudeDesigns(song.id, { ...bare, poster: worn });
    expect(auto(await stored(song.id))).toBe(true);
    expect(auto(await selectForProject(song.id, set.directions[1].id))).toBe(false);
    expect(auto(await undoForProject(song.id))).toBe(false);

    // Claude's design of three hours ago with the composer's picture, no poster: the button is free
    const old = await makeSong();
    await updateProject(old.id, (p) => {
      p.planSource = { engine: "claude", model: "m1", at: new Date(NOW.getTime() - 3 * 60 * 60_000).toISOString() };
    });
    expect(auto(await projectOf(await post(old.id)))).toBe(false);
    expect(auto(await projectOf(await patchSong(old.id, { poster: { ...worn, on: false } })))).toBe(false);
    expect(auto(await projectOf(await patchSong(old.id, { poster: worn })))).toBe(false);
  });

  it("a pick by hand is final: a poster, a look, a model, a piece; a size, a section or a note is no pick", async () => {
    const song = await claudeSong();
    const plan = song.plan!;
    const labelled = { ...plan, sections: plan.sections.map((s, i) => (i ? s : { ...s, label: "開場" })) };
    expect(auto(await projectOf(await patchSong(song.id, { plan: labelled })))).toBe(true);
    const picks: Array<[string, unknown]> = [
      ["style", { poster: { ...worn, style: "wave" } }],
      ["inks", { poster: { ...worn, inks: "lavender" } }],
      ["the look", { poster: { ...worn, on: false } }],
      ["a model", { plan: { ...plan, sceneProgram: picked(plan.sceneProgram!, {}) } }],
      ["a piece", { plan: { ...plan, sceneProgram: { ...plan.sceneProgram!, sculpture: undefined, monument: { form: "ribbon", material: "silver" } } } }],
    ];
    for (const [name, body] of picks) {
      const s = await claudeSong();
      expect(auto(s), name).toBe(true);
      expect(auto(await projectOf(await patchSong(s.id, body))), name).toBe(false);
      // …also when everything is put back as it was
      expect(auto(await projectOf(await patchSong(s.id, { plan }))), `${name}, back`).toBe(false);
    }
    // 主角大小 is not another model
    const own = { ...worn, subject: "own" as const };
    const s = await claudePaints(song.id, written({ sculpture: { library: "door" } }), own);
    const sized = await projectOf(await patchSong(s.id, { plan: { ...s.plan!, sceneProgram: { ...s.plan!.sceneProgram!, sculpture: { library: "door", size: 1.2 } } } }));
    expect(sized.plan!.sceneProgram!.sculpture).toEqual({ library: "door", size: 1.2 });
    expect(auto(sized)).toBe(true);
  });

  it("once per run: the paid look clears it, and nothing the operator picks afterwards makes another due", async () => {
    // Claude chose the poster and built its model in one run
    const s0 = await claudeSong();
    const song = await claudePaints(s0.id, written({ sculpture: { library: "door" } }), { ...worn, subject: "own" });
    expect(auto(song)).toBe(true);
    const saved = await runVisualReview(song.id, request(song), deps(keep));
    expect(auto(saved)).toBe(false);
    const program = saved.plan!.sceneProgram!;
    const umbrella = picked(program, {});
    // a model, a 雕塑畫面, the picture kept in `replaced`, the other look and back
    for (const body of [
      { plan: { ...saved.plan!, sceneProgram: umbrella } },
      { plan: { ...saved.plan!, sceneProgram: { ...umbrella, sculpture: undefined, monument: { form: "ring", material: "ice" } } } },
      { plan: { ...saved.plan!, sceneProgram: { ...program, review: undefined } } },
      { poster: { ...worn, subject: "own", on: false } },
      { poster: { ...worn, subject: "own", on: true } },
      { poster: { ...worn, style: "wave" } },
    ])
      expect(auto(await projectOf(await patchSong(song.id, body))), JSON.stringify(body).slice(0, 80)).toBe(false);
    // Claude's next run is new work
    expect(auto(await claudeDesigns(song.id, { ...bare, poster: { ...worn, inks: "sky" } }))).toBe(true);
  });

  it("a run without Claude, one that keeps the look and an edit that leaves the poster alone ask for none", async () => {
    const song = await claudeSong();
    await runVisualReview(song.id, request(song), deps(keep));
    const plan = { ...bare, poster: worn };
    for (const body of [{ steps: ["design" as const], keepLook: true }, { steps: ["research" as const, "design" as const] }, { steps: ["design" as const], instruction: "副歌再亮一點" }]) {
      vi.spyOn(designer, "researchSong").mockResolvedValue({ brief: "# 研究", sources: [], engine: "claude", createdAt: NOW.toISOString() });
      expect(auto(await claudeDesigns(song.id, plan, body)), JSON.stringify(body)).toBe(false);
    }
    // words that Claude answered with another poster: that is its work
    expect(auto(await claudeDesigns(song.id, { ...bare, poster: { ...worn, inks: "taxi" } }, { steps: ["design"], instruction: "黃一點" }))).toBe(true);
    // 「這次用免費研究」 right after it must not end in a paid look
    await runPipeline(song.id, { steps: ["design"], free: true }).run.finished;
    expect(auto(await stored(song.id))).toBe(false);
  });

  it("saves the changed poster, leaves the program alone, and says which picture the line is about", async () => {
    const song = await claudeSong();
    const saved = await runVisualReview(song.id, request(song), deps(teal));
    expect(saved.plan!.poster).toEqual({ ...worn, inks: "teal", vary: 9 });
    expect(saved.plan!.sceneProgram!.source).toBe(song.plan!.sceneProgram!.source);
    // the picks the verdict leaves on the wall: the page shows the line while they are there
    expect(saved.plan!.sceneProgram!.review).toMatchObject({ verdict: "revised", notes: "換成海與珊瑚。", of: { style: "print", inks: "teal", subject: "tram", glyph: "歌", vary: 9 } });
    expect(visualReviewStatus(saved, { configured: true })).toMatchObject({ eligible: true, auto: false, running: false });
    expect(saved.thumb).toMatchObject({ plan: planHash(saved.plan) });
    const kept = await runVisualReview(song.id, request(saved, true), deps(keep));
    expect(kept.plan!.sceneProgram!.review!.of).toEqual({ style: "print", inks: "teal", subject: "tram", glyph: "歌", vary: 9 });
    // it survives a save of the plan and a normalization of the program
    expect((await projectOf(await patchSong(song.id, { plan: kept.plan }))).plan!.sceneProgram!.review).toEqual(kept.plan!.sceneProgram!.review);
    expect(normalizeSceneProgram(kept.plan!.sceneProgram, { sections: base.sections })!.review).toEqual(kept.plan!.sceneProgram!.review);
  });

  it("frames of another poster are refused, and a poster changed meanwhile is kept", async () => {
    const song = await claudeSong();
    const program = song.plan!.sceneProgram!;
    expect(reviewStamp(program, worn)).not.toBe(reviewStamp(program, { ...worn, inks: "teal" }));
    expect(reviewStamp(program, worn)).not.toBe(reviewStamp(program));
    const before = request(song, true);
    const changed = await updateProject(song.id, (p) => {
      p.plan = { ...p.plan!, poster: { ...worn, inks: "moss" } };
    });
    await expect(runVisualReview(song.id, before, deps(keep))).rejects.toMatchObject({ status: 409 });
    const d = during(deps(teal), () => patchSong(song.id, { poster: { ...worn, inks: "taxi" } }));
    await expect(runVisualReview(song.id, request(changed), d)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("沒有套用") });
    const after = await stored(song.id);
    expect(after.plan!.poster).toEqual({ ...worn, inks: "taxi" });
    expect(after.plan!.sceneProgram!.review).toBeUndefined();
    // the turn was paid for: whatever the operator picks next, no other look starts on its own
    expect(visualReviewStatus(after, { configured: true })).toMatchObject({ eligible: true, auto: false });
    for (const poster of [{ ...worn, vary: 77 }, { ...worn, style: "collage" as const }, worn]) expect(auto(await projectOf(await patchSong(song.id, { poster })))).toBe(false);
  });

  it("a look at the picture is saved on it when a poster goes up meanwhile, and nothing is looked at twice", async () => {
    // a poster that was switched off (PATCH), and a song from before there were any (POST)
    const cases: Array<[string, DesignPlan, (id: string) => Promise<Response>]> = [
      ["PATCH", { ...bare, poster: { ...worn, on: false } }, (id) => patchSong(id, { poster: worn })],
      ["POST", bare, (id) => post(id)],
    ];
    for (const [name, plan, press] of cases) {
      const song = await claudePaints((await makeSong(plan)).id, written());
      expect(auto(song), name).toBe(true);
      const d = during(deps(keep), async () => expect((await press(song.id)).status).toBe(200));
      const saved = await runVisualReview(song.id, request(song), d);
      expect(saved.plan!.poster, name).toMatchObject({ on: true });
      expect(saved.plan!.sceneProgram!.review, name).toMatchObject({ verdict: "keep", of: null });
      expect(auto(saved), name).toBe(false);
      expect(auto(await projectOf(await patchSong(song.id, { poster: { ...saved.plan!.poster, on: false } }))), name).toBe(false);
    }
  });

  it("…and a look at the poster when 電影感 is pressed meanwhile: the picks change, the switch stays the operator's", async () => {
    const s0 = await claudeSong();
    const song = await claudePaints(s0.id, written({ sculpture: { library: "door" } }), worn);
    const saved = await runVisualReview(song.id, request(song), during(deps(teal), () => patchSong(song.id, { poster: { ...worn, on: false } })));
    expect(saved.plan!.poster).toEqual({ ...worn, inks: "teal", vary: 9, on: false });
    expect(saved.plan!.sceneProgram!.review).toMatchObject({ verdict: "revised", of: { inks: "teal" } });
    // Claude's own picture is on the wall now; its run had its look
    expect(visualReviewStatus(saved, { configured: true })).toMatchObject({ eligible: true, auto: false });
  });

  it("a model swapped or resized while Claude looks at a poster that does not print it stays; one it prints voids the look", async () => {
    const tree: SceneProgram = composeSculptureProgram({ model: "tree", sections: base.sections, seed: 7 })!;
    const letter: SceneProgram = composeSculptureProgram({ model: "letter", set: undefined, sections: base.sections, seed: 7 })!;
    const swaps: Array<[string, SceneProgram]> = [
      ["another model on the same backdrop", { ...letter, source: tree.source }],
      ["another size", { ...tree, sculpture: { library: "tree", size: 1.25 } }],
    ];
    for (const [name, next] of swaps) {
      const make = async (poster: Poster) => claudeDesigns((await makeSong({ ...bare, poster, sceneProgram: tree })).id, { ...bare, poster, sceneProgram: tree });
      const beside = await make(worn);
      const saved = await runVisualReview(beside.id, request(beside), during(deps(teal), () => patchSong(beside.id, { plan: { ...beside.plan!, sceneProgram: next } })));
      expect(saved.plan!.sceneProgram!.sculpture, name).toEqual(next.sculpture);
      expect(saved.plan!.sceneProgram!.title, name).toBe(next.title);
      expect(saved.plan!.sceneProgram!.review, name).toMatchObject({ verdict: "revised" });
      expect(saved.plan!.poster, name).toMatchObject({ inks: "teal" });

      const own: Poster = { ...worn, subject: "own" };
      const printed = await make(own);
      expect(reviewStamp(tree, own), name).not.toBe(reviewStamp(next, own));
      expect(reviewStamp(tree, worn), name).toBe(reviewStamp(next, worn));
      await expect(runVisualReview(printed.id, request(printed), during(deps(teal), () => patchSong(printed.id, { plan: { ...printed.plan!, sceneProgram: next } })))).rejects.toMatchObject({ status: 409 });
      const after = (await stored(printed.id)).plan!;
      expect(after.sceneProgram!.sculpture, name).toEqual(next.sculpture);
      expect(after.poster, name).toEqual(own);
    }
  });
});
