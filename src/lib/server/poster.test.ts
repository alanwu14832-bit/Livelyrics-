// 音樂祭看板 (round 43) on a stored song: POST /api/projects/[id]/poster, the scene step and 看成品 of a
// poster song as the pipeline and the review job run them, and an adopted direction.

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/projects/[id]/poster/route";
import { POST as PROCESS } from "@/app/api/projects/[id]/process/route";
import { PATCH } from "@/app/api/projects/[id]/route";
import { stampOf, thumbCandidates } from "@/components/home/thumb-backfill";
import { planHash } from "@/lib/plan-hash";
import { INK_SET_IDS } from "@/lib/poster/inks";
import type { Poster } from "@/lib/poster/spec";
import { activePoster } from "@/lib/poster/view";
import { unknownWall, wallPicks } from "@/lib/poster/worn";
import { normalizeSceneProgram } from "@/lib/stage/program/model";
import { composeSculptureProgram } from "@/lib/stage/sculpture/compose";
import type { DesignPlan, Project, ProjectSummary, SceneProgram } from "@/lib/types";
import { reviseForProject, selectForProject, undoForProject } from "./directions";
import * as designer from "./designer";
import { offlineDesign } from "./designer/offline";
import { CINEMA_ONLY } from "./designer/poster-words";
import { demoInput } from "./designer/testing/fixtures";
import { fakeTransport, message, text } from "./designer/testing/fake-claude";
import { runPipeline } from "./pipeline";
import { createProject, getProject, listProjects, listRecentLooks, summarize, updateProject } from "./storage";
import { reviewStamp, runVisualReview, visualReviewStatus } from "./visual-review";

// (real runs with a picture rendered on the CPU after each step)
vi.setConfig({ testTimeout: 30_000 });

const input = demoInput();
const base = offlineDesign(input);
const bare: DesignPlan = { ...base, poster: undefined };
const worn: Poster = { on: true, style: "print", inks: "ember", subject: "tram", glyph: "歌", vary: 3 };
const NOW = new Date();
/** A picture Claude might write: one disc on the right, cleared under the words (cheap to render on the CPU). */
const DISC = `vec3 scene(vec2 fc) {
  float d = sdCircle(centered(fc) - vec2(0.35, 0.0), uParams.x * 0.6);
  vec3 col = mix(uBg * 0.6, vec3(0.62, 0.55, 0.5), fill(d));
  return mix(col, uBg * 0.6, wordsMask(fc / uRes, 0.05));
}`;
/** The designer itself, whatever a test puts in its place. */
const real = { designSong: designer.designSong, designSceneProgram: designer.designSceneProgram };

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

const patchSong = (id: string, body: unknown) => PATCH(new Request(`http://localhost/api/projects/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const stored = async (id: string) => (await getProject(id))!;
/** 看成品 would start on its own. */
const auto = (p: Project, now?: number) => visualReviewStatus(p, { configured: true, now }).auto;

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

describe("POST /api/projects/[id]/poster { look }: one song of 整批換風格", () => {
  const STILL = "data:image/jpeg;base64,/9j/4AAQ";
  const turn = async (id: string, look: string, still?: { url: string; updatedAt: string; model?: string }) => {
    const r = await post(id, { look, still });
    expect(r.status).toBe(200);
    return (await r.json()) as { changed: boolean; summary: ProjectSummary; plan: DesignPlan };
  };
  const tick = () => new Promise((r) => setTimeout(r, 5));

  it("gives an old song its first poster and leaves the rest as it was: the design, the date, its place in the library", async () => {
    const song = await makeSong();
    await tick();
    const newer = await makeSong();
    await tick();
    const { changed, summary, plan } = await turn(song.id, "poster");
    const saved = await stored(song.id);
    expect(changed).toBe(true);
    expect(plan).toEqual(saved.plan);
    expect(activePoster(plan)).toBeTruthy();
    expect({ ...plan, poster: undefined }).toEqual({ ...song.plan, poster: undefined });
    expect(saved.updatedAt).toBe(song.updatedAt);
    expect((await listProjects()).map((p) => p.id)).toEqual([newer.id, song.id]);
    // (the page names a still after the song it was made of: the list and the song itself give the same name)
    for (const p of [saved, song, await stored(newer.id)]) expect(thumbCandidates([{ ...summarize(p), thumb: undefined }], new Set())).toEqual([stampOf(p)]);
    // the card gets what the library says, with a picture in the poster's inks
    expect(summary).toEqual((await listProjects())[1]);
    expect(summary.look).toMatchObject({ poster: plan.poster!.style, inks: plan.poster!.inks });
    expect(saved.thumb).toMatchObject({ kind: "frame", plan: planHash(saved.plan), url: summary.thumb });
  });

  it("brings a stored poster back, every pick of it; 電影感 takes it off the wall and keeps it", async () => {
    const song = await makeSong({ ...bare, poster: { ...worn, on: false } });
    expect((await turn(song.id, "poster")).plan.poster).toEqual(worn);
    const back = await turn(song.id, "cinema");
    expect(back.plan).toEqual({ ...bare, poster: { ...worn, on: false } });
    expect(back.summary.look?.poster).toBeUndefined();
    expect((await turn(song.id, "poster")).plan.poster).toEqual(worn);
    expect((await stored(song.id)).updatedAt).toBe(song.updatedAt);
  });

  it("the card's own still comes back with the look; without one, or with one of an older design, the server draws a rough frame", async () => {
    const song = await makeSong({ ...bare, poster: worn });
    const { summary, plan } = await turn(song.id, "cinema", { url: STILL, updatedAt: song.updatedAt });
    expect(summary.thumb).toBe(STILL);
    expect((await stored(song.id)).thumb).toEqual({ url: STILL, plan: planHash(plan) });
    expect((await turn(song.id, "poster")).summary.thumb).toMatch(/^data:image\/png/);
    // (with the version of the 立體主角 it shows, or the library would take it for an old picture)
    expect((await turn(song.id, "cinema", { url: STILL, updatedAt: song.updatedAt, model: "5ed62c4a47" })).summary).toMatchObject({ thumb: STILL, thumbModel: "5ed62c4a47" });
    expect((await stored(song.id)).thumb).toEqual({ url: STILL, plan: planHash(plan), model: "5ed62c4a47" });
    await turn(song.id, "poster");
    // somebody designed it again in another window; the page that presses still has the old list
    await tick();
    await updateProject(song.id, (p) => void (p.plan = { ...p.plan!, keyVisual: { ...p.plan!.keyVisual, title: "新的設計" } }));
    expect((await turn(song.id, "cinema", { url: STILL, updatedAt: song.updatedAt })).summary.thumb).toMatch(/^data:image\/png/);
  });

  it("a song that has the look already is left alone, its picture too", async () => {
    const song = await updateProject((await makeSong({ ...bare, poster: worn })).id, (p) => {
      p.thumb = { url: STILL, plan: planHash(p.plan) };
    });
    const file = path.join(root, "projects", song.id, "project.json");
    const before = await fs.stat(file);
    await tick();
    const { changed, summary } = await turn(song.id, "poster", { url: "data:image/jpeg;base64,AAAA", updatedAt: song.updatedAt });
    expect(changed).toBe(false);
    expect(summary.thumb).toBe(STILL);
    expect((await fs.stat(file)).mtimeMs).toBe(before.mtimeMs);
    const old = await makeSong();
    const same = await turn(old.id, "cinema");
    expect(same.changed).toBe(false);
    expect(same.plan).toEqual(bare);
  });

  it("復原 (`given`) changes a song only while it still wears what it was given: any other pick since stays on the wall", async () => {
    const back = async (id: string, given: string) => {
      const r = await post(id, { look: "cinema", given });
      expect(r.status).toBe(200);
      return ((await r.json()) as { changed: boolean; summary: ProjectSummary }).changed;
    };
    const song = await makeSong({ ...bare, poster: { ...worn, on: false } });
    const given = wallPicks((await turn(song.id, "poster")).summary);
    expect(given).toBe(["print/ember", worn.subject, worn.glyph, worn.vary].join("/"));
    // in another window: the same style and inks in another arrangement, another thing printed, another character
    for (const pick of [{ vary: worn.vary + 1 }, { subject: "none" }, { glyph: "雪" }] as Partial<Poster>[]) {
      await patchSong(song.id, { poster: { ...worn, ...pick } });
      const wall = await stored(song.id);
      expect(await back(song.id, given), JSON.stringify(pick)).toBe(false);
      expect(await stored(song.id)).toEqual(wall);
    }
    await patchSong(song.id, { poster: worn });
    expect(await back(song.id, given)).toBe(true);
    expect((await stored(song.id)).plan!.poster).toEqual({ ...worn, on: false });
    // a song whose answer got lost goes by its date: until somebody works on it
    const lost = await makeSong({ ...bare, poster: { ...worn, on: false } });
    await turn(lost.id, "poster");
    expect(await back(lost.id, unknownWall(lost))).toBe(true);
    await turn(lost.id, "poster");
    await tick();
    await patchSong(lost.id, { poster: { ...worn, vary: 7 } });
    expect(await back(lost.id, unknownWall(lost))).toBe(false);
  });

  it("the same words nine times over: no song gets the style or the inks of the ones beside it", async () => {
    for (let i = 0; i < 9; i++) {
      await makeSong();
      await tick();
    }
    const songs = await listProjects();
    for (const p of songs) await turn(p.id, "poster");
    const looks = (await listProjects()).map((p) => p.look!);
    expect((await listProjects()).map((p) => p.id)).toEqual(songs.map((p) => p.id));
    for (const key of ["poster", "inks"] as const) {
      const worn = looks.map((l) => l[key]!);
      expect(worn.every(Boolean)).toBe(true);
      worn.forEach((x, i) => expect(x, `${key} ${worn.join(" ")}`).not.toBe(worn[i + 1]));
      expect(new Set(worn).size, worn.join(" ")).toBeGreaterThanOrEqual(5);
    }
  });

  it("…nor the ones of a poster that is switched off beside it: the run brings that one back a moment later (round 46)", async () => {
    // (the songs are made alike: only what is beside it keeps the upper one from the very same poster)
    for (let i = 0; i < 6; i++) {
      const below = await makeSong();
      await tick();
      const above = await makeSong();
      await tick();
      await turn(below.id, "poster");
      await turn(below.id, "cinema");
      expect((await listProjects()).slice(0, 2).map((p) => [p.id, p.look?.poster])).toEqual([[above.id, undefined], [below.id, undefined]]);
      await turn(above.id, "poster");
      await turn(below.id, "poster");
      const [a, b] = (await listProjects()).map((p) => p.look!);
      expect([a.poster, a.inks].every(Boolean)).toBe(true);
      expect(a.poster, `pair ${i}`).not.toBe(b.poster);
      expect(a.inks, `pair ${i}`).not.toBe(b.inks);
    }
  });

  it("a song whose file is damaged does not keep the ones beside it from changing (round 46)", async () => {
    const songs: Project[] = [];
    for (let i = 0; i < 3; i++) {
      songs.push(await makeSong());
      await tick();
    }
    const file = path.join(root, "projects", songs[1].id, "project.json");
    const { atime, mtime } = await fs.stat(file);
    await fs.writeFile(file, (await fs.readFile(file, "utf8")).slice(0, 400));
    await fs.utimes(file, atime, mtime);
    // (the library lists it, so that it can be deleted, between the two)
    expect((await listProjects()).map((p) => p.id)).toEqual([songs[2].id, songs[1].id, songs[0].id]);
    await expect(getProject(songs[1].id)).rejects.toThrow(/已損毀/);
    for (const i of [2, 0]) expect((await turn(songs[i].id, "poster")).changed, `song ${i}`).toBe(true);
  });

  it("is a pick by hand: no paid look at the picture starts on its own afterwards", async () => {
    const song = await claudeDesigns((await makeSong({ ...bare, poster: worn })).id, { ...bare, poster: worn });
    expect(auto(song)).toBe(true);
    await turn(song.id, "cinema");
    expect(auto(await stored(song.id))).toBe(false);
    await turn(song.id, "poster");
    expect(auto(await stored(song.id))).toBe(false);
  });

  it("answers in Chinese when it cannot: a bad body, no song, no design, a run in progress", async () => {
    const song = await makeSong();
    const still = (url: unknown, model?: unknown) => ({ look: "cinema", still: { url, updatedAt: song.updatedAt, model } });
    const bad = [{ look: "film" }, still(STILL, 7), still(STILL, "../x"), still(STILL, null), { look: null }, { look: "poster", salt: 1 }, still("data:image/png;base64,AAAA"), still(`data:image/jpeg;base64,${"A".repeat(48_000)}`), still(7), { look: "cinema", still: STILL }, { look: "cinema", still: null }, { look: "cinema", given: 7 }, { look: "cinema", given: null }];
    for (const body of bad) expect((await post(song.id, body)).status, JSON.stringify(body).slice(0, 80)).toBe(400);
    expect((await post(song.id, still(`data:image/jpeg;base64,${"A".repeat(60_000)}`))).status).toBe(413);
    expect((await post("p-does-not-exist", { look: "poster" })).status).toBe(404);
    const refused = async (id: string) => {
      const r = await post(id, { look: "poster" });
      return `${r.status} ${((await r.json()) as { error: string }).error}`;
    };
    expect(await refused((await makeSong(null)).id)).toMatch(/^409 這首歌還沒有設計方案/);
    const said: string[] = [];
    vi.spyOn(designer, "designSong").mockImplementation(async () => {
      said.push(await refused(song.id));
      return bare;
    });
    await runPipeline(song.id, { steps: ["design"] }).run.finished;
    expect(said).toEqual(["409 這首歌正在處理中，完成後再換畫面風格。"]);
    expect((await stored(song.id)).plan!.poster).toBeUndefined();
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
  });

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

describe("a run that is not about the poster", () => {
  /** Claude through the real designer, with scripted answers. */
  const claude = (...answers: unknown[]) => {
    vi.spyOn(designer, "isClaudeConfigured").mockReturnValue(true);
    const t = fakeTransport(answers.map((body) => (body instanceof Error ? body : message([text(JSON.stringify(body))], "end_turn", { model: "m1" }))));
    const deps = { transport: t, configured: true, model: "m1" };
    vi.spyOn(designer, "designSong").mockImplementation((req, cb, d) => real.designSong(req, cb, { ...d, ...deps }));
    vi.spyOn(designer, "designSceneProgram").mockImplementation((req, plan, cb, d, o) => real.designSceneProgram(req, plan, cb, { ...d, ...deps }, o));
    vi.spyOn(designer, "researchSong").mockResolvedValue({ brief: "# 研究", sources: [], engine: "claude", model: "m1", createdAt: NOW.toISOString() });
    return t;
  };
  const scene = { title: "一片海", concept: "海。", rationale: "", sculpture: null, source: DISC, keyMoment: null, sections: base.sections.map((s) => ({ sectionId: s.id, mode: 0, params: [0.5, 0.5, 0.5, 0.5], zone: { x: 0.05, y: 0.2, w: 0.4, h: 0.6 }, relation: "plain", note: "" })) };
  const lighthouse = { sculpture: JSON.stringify({ name: "燈塔", materials: { wall: { color: "ink", kind: "matte", tone: 0.9 } }, parts: [{ shape: "cylinder", mat: "wall", r: 0.5, h: 2.2 }] }), concept: "燈塔。", poster: { style: "labels", inks: "taxi", glyph: "燈" } };
  const messages = async (id: string, body: Parameters<typeof runPipeline>[1]) => {
    const out: string[] = [];
    const run = runPipeline(id, body);
    run.subscribe((e) => {
      if (e.type === "log") out.push(e.message);
      if (e.type === "step" && e.message) out.push(`${e.step} ${e.status} ${e.message}`);
    });
    await run.run.finished;
    return out;
  };

  it("「重新產生畫面」 under 電影感的設定 draws the design's own picture: the same request as without a poster, which stays as it is", async () => {
    const withPoster = await makeSong({ ...bare, poster: { ...worn, subject: "none" } });
    const without = await makeSong(bare);
    const t = claude(...Array.from({ length: 12 }, () => scene));
    for (const instruction of ["更安靜、留白更多", "不要立體主角，主角用畫的"]) {
      const at = t.calls.length;
      await messages(withPoster.id, { steps: ["scene"], scene: "cinema", instruction });
      const mine = t.calls.slice(at);
      await messages(without.id, { steps: ["scene"], instruction });
      const theirs = t.calls.slice(at + mine.length);
      expect(mine.length, instruction).toBe(theirs.length);
      // (the song's id seeds the examples in the prompt: the rules and the answer's shape are the GLSL picture's)
      expect(mine[0].system, instruction).toEqual(theirs[0].system);
      expect(mine[0].output_config, instruction).toEqual(theirs[0].output_config);
    }
    const after = await stored(withPoster.id);
    expect(after.plan!.poster).toEqual({ ...worn, subject: "none" });
    expect(after.plan!.sceneProgram).toMatchObject({ engine: "claude", title: "一片海", source: DISC });
    // it is not on the wall: nobody pays for a look at the poster, nor at the picture when 電影感 is pressed
    expect(auto(after)).toBe(false);
    expect(auto(await projectOf(await patchSong(withPoster.id, { poster: { ...worn, on: false } })))).toBe(false);
    // while without a poster the picture is looked at once, as ever
    expect(auto(await stored(without.id))).toBe(true);
  });

  it("…and without Claude another drawing of the composer's, not another arrangement of the sheets", async () => {
    const song = await makeSong({ ...bare, poster: worn });
    await messages(song.id, { steps: ["scene"], scene: "cinema", free: true });
    const after = (await stored(song.id)).plan!;
    expect(after.poster).toEqual(worn);
    expect(after.sceneProgram!.recipe).not.toBe(base.sceneProgram!.recipe);
  });

  it("two redraws in a row are two runs: a poster run is not answered with the 電影感 one, nor the other way", async () => {
    const song = await makeSong({ ...bare, poster: worn });
    const a = runPipeline(song.id, { steps: ["scene"], scene: "cinema", free: true });
    await a.run.finished;
    expect(runPipeline(song.id, { steps: ["scene"], scene: "cinema", free: true }).run.runId).toBe(a.run.runId);
    const b = runPipeline(song.id, { steps: ["scene"], free: true });
    expect(b.run.runId).not.toBe(a.run.runId);
    await b.run.finished;
    const c = runPipeline(song.id, { steps: ["scene"], free: true, keepLook: true });
    expect(c.run.runId).not.toBe(b.run.runId);
    await c.run.finished;
  });

  it("a page that joins a run is told whether it is its own: the look and the 電影感 redraw count", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    vi.spyOn(designer, "designSceneProgram").mockImplementation(async (_req, plan) => gate.then(() => ({ program: plan.sceneProgram!, engine: "offline" as const })));
    const song = await makeSong({ ...bare, poster: worn });
    const first = runPipeline(song.id, { steps: ["scene"], scene: "cinema" });
    const join = async (body: unknown) => {
      const r = await PROCESS(new Request(`http://localhost/api/projects/${song.id}/process`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: song.id }) });
      const reader = r.body!.getReader();
      let seen = "";
      while (!seen.includes("sameRequest")) seen += new TextDecoder().decode((await reader.read()).value);
      await reader.cancel();
      return /"sameRequest":(true|false)/.exec(seen)?.[1];
    };
    try {
      expect(await join({ steps: ["scene"], scene: "cinema" })).toBe("true");
      expect(await join({ steps: ["scene"] })).toBe("false");
      expect(await join({ steps: ["scene"], scene: "cinema", keepLook: true })).toBe("false");
    } finally {
      release();
      await first.run.finished;
    }
  });

  it("words that change nothing on the wall: the log line and the step's done message say so, and only then", async () => {
    const run = async (plan: DesignPlan, instruction: string) => {
      const song = await makeSong(plan);
      const log = await messages(song.id, { steps: ["design"], free: true, instruction });
      return { log, done: log.find((l) => l.startsWith("design done"))!, poster: (await stored(song.id)).plan!.poster };
    };
    const size = await run({ ...bare, poster: worn }, "字大一點");
    expect(size.poster).toEqual(worn);
    expect(size.log).toContain(CINEMA_ONLY);
    expect(size.done.endsWith(`個操作提示。${CINEMA_ONLY}`)).toBe(true);
    expect(CINEMA_ONLY).toContain("牆上的看板沒有變");
    const green = await run({ ...bare, poster: worn }, "用螢光綠");
    expect(green.poster).toEqual({ ...worn, inks: "acid" });
    const off = await run({ ...bare, poster: { ...worn, on: false } }, "字大一點");
    const none = await run(bare, "字大一點");
    expect(none.poster).toBeUndefined();
    for (const r of [green, off, none]) {
      expect(r.log.join()).not.toContain("牆上的看板");
      expect(r.done).not.toContain("看板");
    }
    expect(none.log.join()).not.toContain("看板");
  });

  /** What Claude's design step answers: the plan with a poster of its own. */
  const design = (poster: unknown) => JSON.parse(JSON.stringify({ ...bare, sceneProgram: undefined, transitionCharacter: undefined, poster }));
  const proposal = { style: "print", inks: "moss", subject: "own", glyph: "燈", reason: "" };
  const arc = { showName: "夏夜", position: 1, total: 8, role: "build" as const, energy: 0.9, emphasis: "primary" as const, note: "" };

  it("a song from before there were posters gets none from a redesign, an arc or new lyric times, with Claude or without", async () => {
    const runs = [{ steps: ["design" as const] }, { steps: ["design" as const, "scene" as const] }, { steps: ["design" as const], arc }, { steps: ["design" as const], keepLook: true }, { steps: ["design" as const], instruction: "副歌再亮一點" }];
    for (const body of runs) {
      const song = await makeSong(bare);
      const log = await messages(song.id, { ...body, free: true });
      expect("poster" in (await stored(song.id)).plan!, JSON.stringify(body)).toBe(false);
      expect(log.join(), JSON.stringify(body)).not.toContain("看板");
      claude(design(proposal), scene);
      const log2 = await messages(song.id, body);
      expect("poster" in (await stored(song.id)).plan!, `Claude ${JSON.stringify(body)}`).toBe(false);
      expect(log2.join(), `Claude ${JSON.stringify(body)}`).not.toContain("看板");
      vi.restoreAllMocks();
    }
  });

  it("a note about something else buys no model with Claude, and a design run without the scene step waits for none", async () => {
    for (const subject of ["umbrella", "none", "still"]) {
      const song = await makeSong({ ...bare, poster: { ...worn, subject } });
      const t = claude(design(proposal), lighthouse);
      const log = await messages(song.id, { steps: ["design", "scene"], instruction: "副歌再亮一點" });
      expect(t.calls, subject).toHaveLength(1);
      // (Claude read the words: its style and inks may move with them)
      expect((await stored(song.id)).plan!.poster, subject).toEqual({ ...worn, inks: "moss", glyph: "燈", subject });
      expect(log.join("\n"), subject).toContain("這個指示沒有要換主角，看板印的東西不變");
      vi.restoreAllMocks();
    }
    // 「不要立體主角」: one call for the design, none for a model
    const song = await makeSong({ ...bare, poster: { ...worn, subject: "umbrella" } });
    const t = claude(design(proposal), lighthouse);
    await messages(song.id, { steps: ["design", "scene"], instruction: "不要立體主角" });
    expect(t.calls).toHaveLength(1);
    expect((await stored(song.id)).plan!.poster!.subject).toBe("none");
    vi.restoreAllMocks();
    // the console's 重新設計 has no step that would build the model Claude wants: the song's other choice, at once
    const console_ = await makeSong({ ...bare, sceneProgram: written(), poster: worn });
    claude(design(proposal));
    await messages(console_.id, { steps: ["design"] });
    const alone = (await stored(console_.id)).plan!;
    expect(alone.poster).toMatchObject({ on: true, style: "print", inks: "moss" });
    expect(alone.poster!.subject).not.toBe("own");
    vi.restoreAllMocks();
    // …while the run that has it builds it
    const both = await makeSong({ ...bare, poster: worn });
    const two = claude(design(proposal), lighthouse);
    await messages(both.id, { steps: ["design", "scene"] });
    expect(two.calls).toHaveLength(2);
    expect((await stored(both.id)).plan!.poster).toMatchObject({ style: "labels", inks: "taxi", subject: "own", glyph: "燈" });
    // …also when the poster is a new one that words asked for: it waits for its model, and gets it
    for (const [plan, instruction] of [[null, "更熱血"], [bare, "換成撕紙拼貼"], [{ ...bare, poster: worn }, "換一個新方向"]] as Array<[DesignPlan | null, string]>) {
      vi.restoreAllMocks();
      const song = await makeSong(plan);
      const calls = claude(design(proposal), { ...lighthouse, poster: null }).calls;
      await messages(song.id, { steps: ["design", "scene"], instruction });
      expect(calls, instruction).toHaveLength(2);
      expect((await stored(song.id)).plan!.poster, instruction).toMatchObject({ on: true, style: "print", inks: "moss", subject: "own" });
    }
    // a poster that is to be left alone gets no model, whatever else is asked for
    vi.restoreAllMocks();
    const left = await makeSong({ ...bare, poster: worn });
    const one = claude(design(proposal), lighthouse);
    await messages(left.id, { steps: ["design", "scene"], instruction: "看板不要動，背景做一座燈塔" });
    expect(one.calls).toHaveLength(1);
    expect((await stored(left.id)).plan!.poster).toEqual(worn);
  });

  it("a scene step of its own makes a look due when Claude made what is printed, a PATCH that says so does not", async () => {
    const hand: Poster = { ...worn, subject: "umbrella", glyph: "", vary: 0 };
    const song = await makeSong({ ...bare, poster: hand });
    const said = await projectOf(await patchSong(song.id, { plan: { ...song.plan!, sceneProgram: written() } }));
    expect(auto(said)).toBe(false);
    const t = claude({ sculpture: "library:umbrella", concept: "", poster: null });
    await messages(song.id, { steps: ["scene"] });
    const made = await stored(song.id);
    expect(t.calls).toHaveLength(1);
    expect(made.plan!.poster).toMatchObject({ on: true, style: "print", inks: "ember", subject: "umbrella" });
    expect(auto(made)).toBe(true);
    await messages(song.id, { steps: ["design"], free: true });
    expect(auto(await stored(song.id))).toBe(false);
  });

  it("「重新研究並設計」 keeps the poster with the world: no model is bought for it, and no other one is announced", async () => {
    const hand: Poster = { ...worn, subject: "umbrella" };
    for (const keepLook of [false, true]) {
      const song = await makeSong({ ...bare, poster: hand });
      const t = claude(JSON.parse(JSON.stringify({ ...bare, sceneProgram: undefined, poster: { style: "wave", inks: "sky", subject: "own", glyph: "", reason: "" } })), lighthouse);
      const log = await messages(song.id, keepLook ? { steps: ["design", "scene"], keepLook } : { steps: ["research", "design", "scene"] });
      expect(t.calls, String(keepLook)).toHaveLength(1);
      expect((await stored(song.id)).plan!.poster, String(keepLook)).toEqual(hand);
      expect(log.join("\n"), String(keepLook)).toContain("scene skipped 保留目前的看板「網點海報」與它的主角");
      expect(log.join("\n"), String(keepLook)).not.toContain("波浪字");
    }
    // without Claude too: the fresh design's own poster is thrown away with it, so the log does not name it
    const free = await makeSong({ ...bare, poster: hand });
    const log = await messages(free.id, { steps: ["research", "design", "scene"], free: true });
    expect((await stored(free.id)).plan!.poster).toEqual(hand);
    expect(log.filter((l) => l.includes("音樂祭看板：") && !l.includes("「網點海報」配「橘火」"))).toEqual([]);
  });
});

describe("an adopted direction", () => {
  /** A song with three directions; the second is from before there were posters, unless `all`. */
  const proposed = async (plan: DesignPlan, all = false) => {
    const song = await makeSong(plan);
    const set = await designer.proposeDirections({ ...input, research: null }, {}, { configured: false });
    const directions = set.directions.map((d, i) => (i === 1 && !all ? { ...d, plan: { ...d.plan, poster: undefined } } : d));
    await updateProject(song.id, (p) => {
      p.directions = { ...set, directions };
    });
    return { song, directions };
  };
  const walls = async (id: string) => activePoster((await stored(id)).plan);

  it("brings its poster, every pick as its card showed it; the song's switch decides whether it shows", async () => {
    for (const on of [true, false]) {
      const { song, directions } = await proposed({ ...bare, poster: { ...worn, on } }, true);
      for (const d of directions) {
        const plan = (await selectForProject(song.id, d.id)).plan!;
        expect(plan.poster, `${d.letter} ${on}`).toEqual({ ...d.plan.poster, on });
        expect(plan.keyVisual.title).toBe(d.plan.keyVisual.title);
      }
    }
    // a song from before there were posters gets the one its band has just seen on the card
    const { song, directions } = await proposed(bare, true);
    expect((await selectForProject(song.id, directions[2].id)).plan!.poster).toEqual(directions[2].plan.poster);
    expect(await walls(song.id)).not.toBeNull();
  });

  it("one from before there were posters looks as its card did: the design itself; the song's own poster waits, switched off", async () => {
    // neither has one: none
    const old = await proposed(bare);
    const adopted = (await selectForProject(old.song.id, old.directions[1].id)).plan!;
    expect(adopted.poster ?? null).toBeNull();
    expect(adopted.keyVisual.title).toBe(old.directions[1].plan.keyVisual.title);
    // the song has one: every pick is there for the switch in 畫面風格, and the wall shows what was signed
    for (const on of [true, false]) {
      const { song, directions } = await proposed({ ...bare, poster: { ...worn, on } });
      const plan = (await selectForProject(song.id, directions[1].id)).plan!;
      expect(plan.poster, String(on)).toEqual({ ...worn, on: false });
      expect(await walls(song.id), String(on)).toBeNull();
      expect((await undoForProject(song.id)).plan!.poster, String(on)).toEqual({ ...worn, on });
    }
    // 「這首歌自己的模型」 is not the direction's: what the poster printed goes on by its name
    const door = composeSculptureProgram({ model: "door", sections: base.sections, seed: 7 })!;
    const { song, directions } = await proposed({ ...bare, sceneProgram: door, poster: { ...worn, subject: "own" } });
    expect((await selectForProject(song.id, directions[1].id)).plan!.poster).toEqual({ ...worn, subject: "door", on: false });
  });

  it("the poster is the one of that moment: a pick made while the direction is being read is not lost", async () => {
    const { song, directions } = await proposed({ ...bare, poster: worn });
    await Promise.all([selectForProject(song.id, directions[1].id), patchSong(song.id, { poster: { ...worn, inks: "moss" } })]);
    expect((await stored(song.id)).plan!.poster).toMatchObject({ style: "print", inks: "moss" });
  });

  it("a note revises the direction's poster by the note's words, not by its name or pitch; the song's plan stays", async () => {
    const { song, directions } = await proposed({ ...bare, poster: worn }, true);
    const d = directions[0];
    const shown: Poster = { on: true, style: "print", inks: "moss", subject: "tram", glyph: "歌", vary: 1 };
    const again = (over: Partial<typeof d>) =>
      updateProject(song.id, (p) => {
        p.directions = { ...p.directions!, directions: p.directions!.directions.map((x) => (x.id === d.id ? { ...x, ...over, plan: { ...x.plan, poster: shown } } : x)) };
      });
    const revise = async (note: string) => {
      const r = await reviseForProject(song.id, d.id, note, { deps: { configured: false } });
      return { poster: r.project.directions!.directions.find((x) => x.id === d.id)!.plan.poster!, logs: r.logs.join("\n"), plan: r.project.plan! };
    };
    // the name and the pitch hold the names of a style, of inks and of a thing
    await again({ name: "黑白撕紙拼貼", pitch: "不要主角，一座燈塔，螢光綠的夜" });
    const size = await revise("字大一點");
    expect(size.poster).toEqual(shown);
    expect(size.logs).toContain("這個意見只改了這個方向的電影感；它的看板沒有變。");
    expect(size.logs).not.toContain("牆上");
    const green = await revise("用螢光綠");
    expect(green.poster).toEqual({ ...shown, inks: "acid" });
    expect(green.plan.poster).toEqual(worn);
    expect(green.logs).not.toContain("沒有變");
    await again({ name: "港口", pitch: "潮水的聲音" });
    for (const [note, line] of [["用青苔", "這個方向的看板已經是這樣了"], ["不要看板", "這個方向的看板沒有拿掉"]]) {
      const same = await revise(note);
      expect(same.poster, note).toEqual(shown);
      expect(same.logs, note).toContain(line);
      expect(same.logs, note).not.toContain("牆上");
    }
  });
});

describe("PATCH { thumb }", () => {
  it("alone keeps the song's date and its place in the library; with anything else it is work on the song", async () => {
    const old = await makeSong();
    const url = "data:image/jpeg;base64,/9j/4AAQ";
    const made = await (await patchSong(old.id, { thumb: { url, plan: planHash(old.plan) } })).json();
    expect(made.thumb.url).toBe(url);
    expect(made.updatedAt).toBe(old.updatedAt);
    expect((await getProject(old.id))!.updatedAt).toBe(old.updatedAt);
    await new Promise((r) => setTimeout(r, 5));
    const worked = await (await patchSong(old.id, { thumb: { url, plan: planHash(old.plan) }, output: { titleCard: true } })).json();
    expect(Date.parse(worked.updatedAt)).toBeGreaterThan(Date.parse(old.updatedAt));
  });

  it("of another design, or of the look the song wore a moment ago, does not take the place of the one it has", async () => {
    const song = await makeSong({ ...bare, poster: worn });
    const poster = planHash(song.plan);
    const url = "data:image/jpeg;base64,/9j/4AAQ";
    // the still of the poster was on its way when 復原 brought 電影感 back, with its own
    const back = (await (await post(song.id, { look: "cinema", still: { url, updatedAt: song.updatedAt } })).json()) as { plan: DesignPlan };
    const late = await projectOf(await patchSong(song.id, { thumb: { url: "data:image/jpeg;base64,AAAA", plan: poster } }));
    expect(late.thumb).toEqual({ url, plan: planHash(back.plan) });
    expect((await stored(song.id)).thumb).toEqual(late.thumb);
  });
});

describe("PATCH { poster } and { plan }", () => {
  it("changes the poster alone: what another window saved in the plan meanwhile stays", async () => {
    const song = await makeSong({ ...bare, poster: worn });
    // the console renamed a section after the design overview had loaded the song
    await updateProject(song.id, (p) => {
      p.plan = { ...p.plan!, sections: p.plan!.sections.map((s, i) => (i ? s : { ...s, label: "開場" })) };
    });
    const r = await patchSong(song.id, { poster: { ...worn, inks: "teal" } });
    expect(r.status).toBe(200);
    const saved = await stored(song.id);
    expect(saved.plan!.poster).toEqual({ ...worn, inks: "teal" });
    expect(saved.plan!.sections[0].label).toBe("開場");
  });

  it("refuses what is no poster, and a song without a design", async () => {
    const song = await makeSong();
    for (const poster of [null, "print", { style: "disco" }]) expect((await patchSong(song.id, { poster })).status).toBe(400);
    expect((await patchSong((await makeSong(null)).id, { poster: worn })).status).toBe(409);
  });

  it("a plan without the key keeps the stored poster: the console never writes its old copy back", async () => {
    const song = await makeSong({ ...bare, poster: worn });
    const { poster, ...console_ } = song.plan!;
    expect(poster).toEqual(worn);
    await patchSong(song.id, { poster: { ...worn, inks: "moss" } });
    const labelled = { ...console_, sections: console_.sections.map((s, i) => (i ? s : { ...s, label: "開場" })) };
    const saved = (await projectOf(await patchSong(song.id, { plan: labelled }))).plan!;
    expect(saved.poster).toEqual({ ...worn, inks: "moss" });
    expect(saved.sections[0].label).toBe("開場");
    // a plan that has one lays it on; one that says there is none takes it away; an old song stays without
    expect((await projectOf(await patchSong(song.id, { plan: { ...labelled, poster: worn } }))).plan!.poster).toEqual(worn);
    expect((await projectOf(await patchSong(song.id, { plan: { ...labelled, poster: null } }))).plan!.poster ?? null).toBeNull();
    expect("poster" in (await projectOf(await patchSong((await makeSong()).id, { plan: labelled }))).plan!).toBe(false);
  });

  it("the poster in a plan is cleaned like one on its own: no unknown ink set, nothing unbounded", async () => {
    const song = await makeSong({ ...bare, poster: worn });
    for (const inks of ["constructor", "__proto__", "toString", "nope", "x".repeat(2_000_000)]) {
      const r = await patchSong(song.id, { plan: { ...bare, poster: { ...worn, inks, subject: inks, glyph: inks, vary: 1e9 + 7 } } });
      expect(r.status, inks.slice(0, 12)).toBe(200);
      const saved = (await projectOf(r)).plan!.poster!;
      const alone = (await projectOf(await patchSong(song.id, { poster: { ...worn, inks, subject: inks, glyph: inks, vary: 1e9 + 7 } }))).plan!.poster!;
      expect(saved, inks.slice(0, 12)).toEqual(alone);
      expect(INK_SET_IDS).toContain(saved.inks);
      expect(JSON.stringify(saved).length).toBeLessThan(120);
    }
    expect((await listRecentLooks())[0]).toMatchObject({ inks: "ember" });
    expect((await patchSong(song.id, { plan: { ...bare, poster: { ...worn, style: "disco" } } })).status).toBe(400);
  });

  it("a pick during a run is refused, in the design step and in the scene step; the rest of a PATCH is not", async () => {
    vi.spyOn(designer, "isClaudeConfigured").mockReturnValue(true);
    const song = await makeSong({ ...bare, poster: worn });
    const answers: string[] = [];
    const press = async (step: string) => {
      const r = await patchSong(song.id, { poster: { ...worn, on: false, inks: "cobalt" } });
      answers.push(`${step} ${r.status} ${((await r.json()) as { error?: string }).error}`);
      expect((await patchSong(song.id, { meta: { title: "新歌名" } })).status).toBe(200);
    };
    vi.spyOn(designer, "designSong").mockImplementation(async () => {
      await press("design");
      return { ...bare, poster: { ...worn, on: false } };
    });
    vi.spyOn(designer, "designSceneProgram").mockImplementation(async (_req, plan) => {
      await press("scene");
      return { program: plan.sceneProgram!, engine: "claude", model: "m1", poster: { ...worn, subject: "own" } };
    });
    await runPipeline(song.id, { steps: ["design", "scene"] }).run.finished;
    expect(answers).toEqual(["design", "scene"].map((s) => `${s} 409 這首歌正在處理中，完成後再換看板。`));
    // (nor does a run turn the poster on or off)
    expect((await stored(song.id)).plan!.poster).toEqual({ ...worn, subject: "own" });
    expect((await patchSong(song.id, { poster: { ...worn, inks: "cobalt" } })).status).toBe(200);
  });

  it("a step that ends writes only what it changed over the poster of that moment", async () => {
    vi.spyOn(designer, "isClaudeConfigured").mockReturnValue(true);
    const song = await makeSong({ ...bare, poster: worn });
    // a whole plan saved from another device while Claude builds the model
    vi.spyOn(designer, "designSceneProgram").mockImplementation(async (_req, plan) => {
      expect((await patchSong(song.id, { plan: { ...bare, poster: { ...worn, on: false, style: "collage", inks: "cobalt", glyph: "夜" } } })).status).toBe(200);
      return { program: plan.sceneProgram!, engine: "claude", model: "m1", poster: { ...worn, inks: "taxi", subject: "own" } };
    });
    await runPipeline(song.id, { steps: ["scene"] }).run.finished;
    expect((await stored(song.id)).plan!.poster).toEqual({ on: false, style: "collage", inks: "taxi", subject: "own", glyph: "夜", vary: 3 });
  });
});

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(120, 7)]).toString("base64");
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
const written = (over: Partial<SceneProgram> = {}): SceneProgram => ({ ...base.sceneProgram!, source: DISC, engine: "claude", model: "m1", title: "Claude 的畫面", createdAt: NOW.toISOString(), ...over });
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
