// 音樂祭看板 (round 43) through the designers: every path that makes a plan gives it a poster, a stored plan
// without one stays without, an operator's 「關閉」 is kept, Claude's proposal is read field by field, the scene
// step asks only for the model that is printed, and 看成品 may change the poster once.

import { afterEach, describe, expect, it, vi } from "vitest";
import { INK_SET_IDS, INK_SETS } from "@/lib/poster/inks";
import { normalizePoster, POSTER_STYLE_INFO, POSTER_STYLES, type Poster } from "@/lib/poster/spec";
import { DesignPlanSchema } from "@/lib/schema";
import { selfCheckConfig } from "@/lib/stage/program/self-check-config";
import { storedSculpture } from "@/lib/stage/sculpture/stored";
import { validateProgram } from "@/lib/stage/program/validate";
import { posterProject, posterViewOf } from "@/lib/poster/view";
import type { DesignPlan, Project } from "@/lib/types";
import { planHash } from "@/lib/plan-hash";
import { frameThumb } from "../thumb";
import { designParams } from "./claude";
import { buildDirections, DirectionDraftSchema, DIRECTIONS_SYSTEM, normalizeDirectionDrafts, offlineDirectionSpecs } from "./directions";
import { designSceneProgram, designSong, normalizePlan, offlineDesign, proposeDirections, reviewPoster } from "./index";
import { checkPlan } from "./manual-reply";
import { buildManualPrompt } from "./manual";
import { jsonOutputFormat } from "./output-schema";
import { choosePoster, posterInput } from "./poster-choice";
import { ALREADY_SO, CINEMA_ONLY, switchNote } from "./poster-words";
import { buildPosterScenePrompt, modelFormat, POSTER_REVIEW_SYSTEM, POSTER_SCENE_SYSTEM, PosterReviewDraftSchema, PosterSceneDraftSchema } from "./poster-scene";
import { SCENE_SYSTEM } from "./scene-program";
import type { SceneReviewFrame } from "./scene-review";
import { AUDIT_SONGS, auditInput, auditSong } from "./testing/audit-songs";
import { fakeTransport, message, text } from "./testing/fake-claude";
import { demoInput } from "./testing/fixtures";
import type { DesignRequest } from "./types";

afterEach(() => vi.unstubAllEnvs());

const req = (over: Partial<DesignRequest> = {}): DesignRequest => ({ ...demoInput(), research: null, ...over });
const base = offlineDesign(demoInput());
const bare: DesignPlan = { ...base, poster: undefined };
const poster = (over: Partial<Poster> = {}): Poster => ({ on: true, style: "print", inks: "ember", subject: "tram", glyph: "歌", vary: 3, ...over });
const withIt = (over: Partial<Poster> = {}): DesignPlan => ({ ...bare, poster: poster(over) });
const lighthouse = { name: "燈塔", materials: { wall: { color: "ink", kind: "matte", tone: 0.9 }, dark: { color: "pri", kind: "matte", tone: 0.08 } }, parts: [{ shape: "cylinder", mat: "wall", r: 0.5, top: 0.34, h: 2.2 }, { shape: "box", mat: "dark", size: [0.9, 0.4, 0.9], at: [0, 2.4, 0] }] };
/** The program under a poster with a model Claude built for the song (a source that is cheap to check). */
const withModel = { ...bare.sceneProgram!, engine: "claude" as const, source: "vec3 scene(vec2 fc) { return uBg * 0.6; }", sculpture: { data: lighthouse } };
const answer = (body: unknown) => message([text(JSON.stringify(body))], "end_turn", { model: "m1" });
const deps = (t: ReturnType<typeof fakeTransport>) => ({ transport: t, configured: true, model: "m1" });
const free = { configured: false };
const systemOf = (t: ReturnType<typeof fakeTransport>, i = 0) => (t.calls[i].system as Array<{ text: string }>)[0].text;
const promptOf = (t: ReturnType<typeof fakeTransport>, i = 0) => {
  const c = t.calls[i].messages[0].content;
  return typeof c === "string" ? c : ((c[c.length - 1] as { text: string }).text ?? "");
};

/** What Claude writes for the design call: the plan with a poster proposal. */
function draftPlan(proposal?: unknown): Record<string, unknown> {
  const d = JSON.parse(JSON.stringify(bare)) as Record<string, unknown>;
  delete d.sceneProgram;
  delete d.transitionCharacter;
  if (proposal !== undefined) d.poster = proposal;
  return d;
}

describe("a plan and its poster", () => {
  it("the offline designer's plan has one, on; it survives normalization and the schema", async () => {
    expect(base.poster).toMatchObject({ on: true });
    expect(DesignPlanSchema.parse(base).poster).toEqual(base.poster);
    const plan = await designSong(req(), {}, free);
    expect(plan.poster!.on).toBe(true);
    expect(normalizePlan(plan, req(), { typeSystem: "keep" }).poster).toEqual(plan.poster);
  });

  it("a stored plan without a poster stays without one; an unknown style is dropped", () => {
    expect(normalizePlan(bare, req(), { typeSystem: "keep" }).poster).toBeUndefined();
    expect(normalizePlan(bare, req()).poster).toBeUndefined();
    expect(normalizePlan({ ...bare, poster: { on: true, style: "disco" } }, req()).poster).toBeUndefined();
    expect(normalizePlan({ ...bare, poster: { on: false, style: "wave", inks: "x", subject: "unicorn", glyph: "海浪", vary: 2 } }, req()).poster).toEqual({ on: false, style: "wave", inks: INK_SET_IDS[0], subject: "own", glyph: "海", vary: 2 });
  });

  it("designed again: off stays off; a new direction prints another", async () => {
    const off = { ...withIt({ style: "wave" }), poster: poster({ style: "wave", on: false }) };
    expect((await designSong(req({ previous: off }), {}, free)).poster!.on).toBe(false);
    expect((await designSong(req({ previous: off, instruction: "換一個新方向" }), {}, free)).poster!.on).toBe(false);
    const fresh = await designSong(req({ previous: base, instruction: "換一個新方向" }), {}, free);
    expect(fresh.poster!.style).not.toBe(base.poster!.style);
    expect(fresh.poster!.inks).not.toBe(base.poster!.inks);
  });

  /** Claude proposes a collage with every design. */
  const collage = { style: "collage", inks: "moss", subject: "umbrella", glyph: "範", reason: "" };
  const claude = (over: Partial<DesignRequest>, proposal: unknown = collage) => designSong(req(over), {}, deps(fakeTransport([answer(draftPlan(proposal))])));
  const arc = { showName: "夏夜", position: 1, total: 8, role: "build" as const, energy: 0.75, emphasis: "primary" as const, note: "" };

  it("a design from before there were posters stays without one, whatever run it goes through", async () => {
    for (const previous of [bare, { ...bare, poster: null }]) {
      for (const over of [{}, { instruction: "黑白" }, { instruction: "嗯哼" }, { instruction: "直排一點，像招牌和波浪" }, { keepWorld: true }, { keepLook: true }, { arc }] as Partial<DesignRequest>[]) {
        const what = JSON.stringify(over).slice(0, 60);
        expect((await designSong(req({ previous, ...over }), {}, free)).poster, `offline ${what}`).toBeUndefined();
        expect((await claude({ previous, ...over })).poster, `Claude ${what}`).toBeUndefined();
      }
      // Claude failed: the plan is kept, and gets none either
      expect((await designSong(req({ previous }), {}, deps(fakeTransport([new Error("boom")])))).poster ?? null).toBeNull();
    }
  });

  it("…until the operator asks for one: another direction, a style by its name, 看板", async () => {
    for (const instruction of ["換一個新方向", "換成撕紙拼貼", "做成音樂祭看板", "幫我換成看板"]) {
      expect((await designSong(req({ previous: bare, instruction }), {}, free)).poster, instruction).toMatchObject({ on: true });
      expect((await claude({ previous: bare, instruction })).poster, instruction).toMatchObject({ on: true, style: "collage", inks: "moss" });
    }
    expect((await designSong(req({ previous: bare, instruction: "換成撕紙拼貼" }), {}, free)).poster!.style).toBe("collage");
    for (const instruction of ["不要看板", "先不要換成撕紙拼貼"]) expect((await designSong(req({ previous: bare, instruction }), {}, free)).poster, instruction).toBeUndefined();
  });

  it("a poster stays as the operator has it, every pick: without words offline, a kept world, a kept look, an arc", async () => {
    const hand = poster({ style: "wave", inks: "teal", subject: "umbrella", glyph: "海", vary: 40 });
    const previous = { ...bare, poster: hand };
    for (const over of [{}, { keepWorld: true }, { keepLook: true }] as Partial<DesignRequest>[]) expect((await designSong(req({ previous, ...over }), {}, free)).poster, JSON.stringify(over)).toEqual(hand);
    for (const over of [{ keepWorld: true }, { keepLook: true }, { keepLook: true, instruction: "黑白" }] as Partial<DesignRequest>[]) expect((await claude({ previous, ...over })).poster, JSON.stringify(over)).toEqual(hand);
    for (const plan of [await designSong(req({ previous, arc }), {}, free), await claude({ previous, arc })]) expect(plan.poster).toMatchObject({ on: true, style: "wave", subject: "umbrella", glyph: "海", vary: 40 });
    // only a plain 重新設計 with Claude takes the designer's new one; the switch is the operator's either way
    expect((await claude({ previous })).poster).toMatchObject({ on: true, style: "collage", inks: "moss", subject: "umbrella", glyph: "範" });
    vi.stubEnv("LIVELYRICS_POSTER", "off");
    expect((await claude({ previous })).poster).toMatchObject({ on: true, style: "collage" });
    expect((await claude({ previous: { ...bare, poster: { ...hand, on: false } } })).poster).toMatchObject({ on: false, style: "collage" });
  });

  it("the song's own model stays printed when the design under it is made anew", async () => {
    // picked by hand in 立體主角: the composer does not put it back
    const picked = { ...base.sceneProgram!, sculpture: { library: "umbrella" } };
    const previous = { ...bare, sceneProgram: picked, poster: poster({ subject: "own" }) };
    const again = await designSong(req({ previous }), {}, free);
    expect(storedSculpture(again.sceneProgram?.sculpture)).toBeNull();
    expect(again.poster).toEqual(poster({ subject: "umbrella" }));
    // a model Claude built travels with its program
    const built = { ...previous, sceneProgram: withModel };
    const kept = await designSong(req({ previous: built }), {}, free);
    expect(kept.poster).toEqual(poster({ subject: "own" }));
    expect(storedSculpture(kept.sceneProgram?.sculpture)?.name).toBe("燈塔");
  });

  it("主角 is the operator's: Claude's edit changes it only when the words ask for a thing", async () => {
    for (const subject of ["none", "still", "umbrella", "own"] as const) {
      const previous = { ...bare, sceneProgram: withModel, poster: poster({ subject }) };
      const edit = (instruction: string, proposal: unknown = { ...collage, subject: "door" }) => claude({ previous, instruction, sceneStep: true }, proposal);
      for (const words of ["副歌再亮一點", "字大一點", "吉他獨奏再炸一點", "鋼琴前奏安靜一點", "換成秀場招牌", "讓月亮更亮"]) expect((await edit(words)).poster, `${subject} ${words}`).toMatchObject({ style: "collage", subject });
      expect((await edit("主角換成一扇門")).poster!.subject, subject).toBe("door");
      expect((await edit("不要立體主角")).poster!.subject, subject).toBe("none");
      // the very thing that is printed, turned down by its name
      expect((await edit("不要雨傘")).poster!.subject, subject).toBe(subject === "umbrella" ? "none" : subject);
      expect((await edit("把燈塔拿掉")).poster!.subject, subject).toBe(subject === "own" ? "none" : subject);
      // Claude wants to build it, but this run has no step that does: the library's own is printed at once
      expect((await claude({ previous, instruction: "主角換成雨傘" }, { ...collage, subject: "a dragon" })).poster!.subject, subject).toBe("umbrella");
    }
  });

  /** All that the stage draws of a poster song with this plan (of a section's own look: whether it shows words, or anything). */
  const wall = (plan: DesignPlan) => {
    const shown = posterProject({ ...demoInput(), plan } as unknown as Project).plan!;
    return JSON.stringify([posterViewOf(shown), shown.sections.map((s) => [s.colorway, s.lyricColor, s.transitionIn, s.scene === "blackout", s.lyricStyle === "hidden"]), shown.typeSystem, shown.sceneProgram]);
  };
  const offline = async (previous: DesignPlan, over: Partial<DesignRequest>) => {
    const logs: string[] = [];
    const plan = await designSong(req({ previous, ...over }), { onLog: (m) => logs.push(m) }, free);
    return { plan, logs };
  };

  it("without Claude the words reach the wall; when they were understood and it is what it was, the log says so", async () => {
    const previous = withIt({ style: "wave", inks: "sky" });
    for (const instruction of ["黑白", "整體藍一點", "主歌用直排歌詞", "副歌更熱血一點", "整體更安靜、留白多一點", "最後一次副歌要最炸", "換成撕紙拼貼", "用螢光綠", "更大聲", "不要立體主角", "主角換成雨傘", "減少歌詞", "換一個新方向", "換成橘色系的配色"]) {
      const { plan, logs } = await offline(previous, { instruction });
      expect(wall(plan), instruction).not.toBe(wall(previous));
      expect(logs, instruction).not.toContain(CINEMA_ONLY);
      expect(logs.join(), instruction).not.toContain("看不懂");
    }
    for (const instruction of ["字大一點", "歌詞放上面", "字體用明體", "看板不要動，整體藍一點"]) {
      const { plan, logs } = await offline(previous, { instruction });
      expect(wall(plan), instruction).toBe(wall(previous));
      expect({ ...plan, poster: undefined }, instruction).not.toEqual({ ...previous, poster: undefined });
      expect(logs.filter((l) => l === CINEMA_ONLY), instruction).toHaveLength(1);
    }
    // a first design takes the words as well
    const first: string[] = [];
    expect((await designSong(req({ instruction: "換成撕紙拼貼，用螢光綠" }), { onLog: (m) => first.push(m) }, free)).poster).toMatchObject({ style: "collage", inks: "acid" });
    expect(first.join()).toContain("看板換成「撕紙拼貼」；看板的墨色換成「螢光綠」");
    expect(first.join()).not.toContain("看不懂");
    // understood, and already so: nothing changes, and it is not called unintelligible
    for (const [instruction, over] of [["換成波浪字", {}], ["用晴空", {}], ["不要主角", { subject: "none" }], ["主角換成一扇門", { subject: "door" }], ["大聲一點", { style: "billboard", inks: "acid" }], ["看板不要動", {}]] as Array<[string, Partial<Poster>]>) {
      const as = { ...previous, poster: { ...previous.poster!, ...over } };
      const { plan, logs } = await offline(as, { instruction });
      expect(plan.poster, instruction).toEqual(as.poster);
      expect(logs, instruction).toContain(ALREADY_SO);
      expect(logs.join(), instruction).not.toContain("看不懂");
    }
    // what nobody understood is said to be that, and changes neither
    const { plan, logs } = await offline(previous, { instruction: "嗯哼" });
    expect(plan.poster).toEqual(previous.poster);
    expect(logs.join()).toContain("看不懂這個指示");
    expect(logs).not.toContain(CINEMA_ONLY);
  });

  it("…while a song that shows 電影感 is edited as it was before there were posters, a switched-off one left alone", async () => {
    const off = withIt({ on: false });
    for (const instruction of ["黑白", "整體用螢光綠色", "副歌更熱血一點", "字大一點", "主歌用直排歌詞，像波浪", "用螢光綠", "不要立體主角"]) {
      const a = await offline(bare, { instruction });
      const b = await offline(off, { instruction });
      expect(b.plan.poster, instruction).toEqual(off.poster);
      expect({ ...b.plan, poster: undefined }, instruction).toEqual({ ...a.plan, poster: undefined });
      expect(a.logs.join(), instruction).not.toContain("看板");
      expect(b.logs, instruction).not.toContain(CINEMA_ONLY);
    }
    // named, it is changed, and stays off
    expect((await offline(off, { instruction: "看板換成撕紙拼貼" })).plan.poster).toEqual({ ...off.poster, style: "collage" });
    // with Claude too: what is on the wall is what the words are about
    for (const instruction of ["黑白", "主角換成雨傘", "看板不要動，更熱血"]) expect((await claude({ previous: off, instruction })).poster, instruction).toEqual(off.poster);
    expect((await claude({ previous: withIt(), instruction: "看板不要動，更熱血" })).poster).toEqual(poster());
    expect((await claude({ previous: off, instruction: "看板換成撕紙拼貼" })).poster).toMatchObject({ on: false, style: "collage", inks: "moss" });
  });

  it("an arc moves the inks by its heat: a breather and a finale never look the same, the rest is the operator's", async () => {
    for (const s of AUDIT_SONGS) {
      const r = { ...auditInput(s), research: null };
      const previous = { ...offlineDesign(r), poster: { ...offlineDesign(r).poster!, subject: "umbrella", vary: 77 } };
      const at = async (energy: number) => (await designSong({ ...r, previous, arc: { ...arc, energy } }, {}, free)).poster!;
      const [low, high] = [await at(0.2), await at(1)];
      expect(low.inks, s.key).not.toBe(high.inks);
      for (const p of [low, high]) expect({ ...p, inks: "" }, s.key).toEqual({ ...previous.poster, inks: "" });
      // run once more it stays where it is
      expect(await at(0.2), s.key).toEqual(low);
    }
    const { logs } = await offline(withIt(), { arc: { ...arc, energy: 0.2 } });
    expect(logs.join()).toMatch(/依整場弧線，看板的墨色換成「.+」；風格、主角與排法不變。/);
    // one that is switched off is not on the wall: it stays as it was left
    const off = withIt({ on: false });
    for (const plan of [(await offline(off, { arc: { ...arc, energy: 0.2 } })).plan, await claude({ previous: off, arc: { ...arc, energy: 0.2 } })]) expect(plan.poster).toEqual(off.poster);
    expect((await offline(off, { arc: { ...arc, energy: 0.2 } })).logs.join()).not.toContain("看板的墨色");
  });

  it("no run switches a poster: 「不要看板」 changes nothing, and the log says where the switch is", async () => {
    for (const instruction of ["不要看板", "把看板關掉", "換回電影感"]) {
      const { plan, logs } = await offline(withIt(), { instruction });
      expect(plan.poster, instruction).toEqual(poster());
      expect(logs, instruction).toContain(switchNote(true));
      expect(logs.join(), instruction).not.toContain("看不懂");
      const said: string[] = [];
      const t = fakeTransport([answer(draftPlan(collage))]);
      expect((await designSong(req({ previous: withIt(), instruction }), { onLog: (m) => said.push(m) }, deps(t))).poster, instruction).toEqual(poster());
      expect(said, instruction).toContain(switchNote(true));
    }
    // …said once, next to what else was asked for; and only where there is one to switch
    const both = await offline(withIt(), { instruction: "不要看板，字大一點" });
    expect(both.logs.filter((l) => l === CINEMA_ONLY || l === switchNote(true))).toEqual([switchNote(true)]);
    expect((await offline(withIt(), { instruction: "不要看板，減少歌詞" })).logs).toContain(switchNote(false));
    for (const previous of [bare, withIt({ on: false })]) expect((await offline(previous, { instruction: "不要看板" })).logs.join()).not.toContain("看板");
    expect((await offline(withIt(), { instruction: "不要看板的紅色，改成藍色系" })).plan.poster).toEqual(poster({ inks: "cobalt" }));
  });

  it("LIVELYRICS_POSTER=off: new designs keep a poster that is not shown", async () => {
    vi.stubEnv("LIVELYRICS_POSTER", "off");
    expect((await designSong(req(), {}, free)).poster!.on).toBe(false);
    expect((await designSong(req(), {}, deps(fakeTransport([answer(draftPlan({ style: "collage", inks: "moss", subject: "none", glyph: "", reason: "" }))])))).poster).toMatchObject({ on: false, style: "collage" });
    // …until the operator asks for one by name: that one is for the wall
    for (const previous of [bare, null]) {
      expect((await designSong(req({ previous, instruction: "換成撕紙拼貼" }), {}, free)).poster).toMatchObject({ on: true, style: "collage" });
      expect((await claude({ previous, instruction: "換成撕紙拼貼" })).poster).toMatchObject({ on: true, style: "collage" });
    }
    expect((await designSong(req({ previous: bare, instruction: "換一個新方向" }), {}, free)).poster!.on).toBe(false);
    vi.unstubAllEnvs();
    // …and the first design of a song whose operator wants none starts without it on the wall
    expect((await designSong(req({ instruction: "不要看板" }), {}, free)).poster!.on).toBe(false);
  });
});

describe("Claude chooses", () => {
  it("the schema offers the poster and the rules teach the look: every style, every ink set with its grounds", () => {
    const p = designParams(req(), "m1");
    const schema = JSON.stringify(p.output_config);
    expect(schema).toContain('"poster"');
    expect(schema).toContain('"monolith"');
    const system = (p.system as Array<{ text: string }>)[0].text;
    expect(system).toContain("# 音樂祭看板 poster");
    for (const id of POSTER_STYLES) expect(system).toContain(`- ${id}（${POSTER_STYLE_INFO[id].label}）`);
    for (const id of INK_SET_IDS) expect(system).toContain(`- ${id}（${INK_SETS[id].label}）：${INK_SETS[id].calm.ground}／${INK_SETS[id].rise.ground}／${INK_SETS[id].loud.ground}／${INK_SETS[id].flip.ground}`);
    expect(system).toContain("不是最安全的一組");
    expect(buildManualPrompt(req(), { target: "plan" }).prompt).toContain("# 音樂祭看板 poster");
  });

  it("a proposal is taken as it is, without counting as a broken field; its reason is told", async () => {
    const logs: string[] = [];
    const plan = await designSong(req(), { onLog: (m) => logs.push(m) }, deps(fakeTransport([answer(draftPlan({ style: "collage", inks: "moss", subject: "umbrella", glyph: "範", reason: "浪花撕成紙邊" }))])));
    expect(plan.poster).toMatchObject({ on: true, style: "collage", inks: "moss", subject: "umbrella", glyph: "範" });
    expect(logs.join("\n")).toContain("音樂祭看板：「撕紙拼貼」配「青苔」。浪花撕成紙邊");
    expect(logs.join("\n")).not.toContain("欄位不符合規格");
  });

  it("missing or wrong fields are the song's own choice", async () => {
    const own = choosePoster(posterInput(demoInput(), bare));
    const bad = await designSong(req(), {}, deps(fakeTransport([answer(draftPlan({ style: "disco", inks: "moss", subject: "a dragon", glyph: "的" }))])));
    expect(bad.poster).toEqual({ ...own, inks: "moss" });
    for (const none of [undefined, null, "x"]) expect((await designSong(req(), {}, deps(fakeTransport([answer(draftPlan(none))])))).poster).toEqual(own);
    // Claude failed: the offline design has its own
    expect((await designSong(req(), {}, deps(fakeTransport([new Error("boom")])))).poster).toEqual(own);
  });

  it("asks for the song's own model: the wish waits for the scene step, on a style that prints one", async () => {
    const wish = async (style: string, over: Partial<DesignRequest> = { sceneStep: true }) => (await designSong(req(over), {}, deps(fakeTransport([answer(draftPlan({ style, inks: "moss", subject: "own", glyph: "" }))])))).poster!;
    for (const style of ["print", "labels", "collage", "concrete"]) expect((await wish(style)).subject, style).toBe("own");
    for (const style of ["billboard", "monolith"]) expect((await wish(style)).subject, style).toBe("none");
    // a run without that step (the console's 重新設計, an arc): the song's other choice at once — a plain run, another
    // direction, and a song that gets its first poster, each over a picture without a model
    const glsl = { ...bare, sceneProgram: { ...withModel, sculpture: undefined } };
    for (const over of [{}, { previous: { ...glsl, poster: poster() } }, { previous: { ...glsl, poster: poster() }, instruction: "換一個新方向" }, { previous: glsl, instruction: "換一個新方向" }] as Partial<DesignRequest>[]) {
      const p = await wish("print", over);
      expect(p, JSON.stringify(Object.keys(over))).toMatchObject({ style: "print", inks: "moss" });
      expect(p.subject, JSON.stringify(Object.keys(over))).not.toBe("own");
    }
    // the step that was to build it got no answer: the song's other choice is printed, never an empty half of a wall
    const plan = { ...bare, sceneProgram: { ...bare.sceneProgram!, sculpture: undefined }, poster: poster({ style: "print", subject: "own" }) };
    const r = await designSceneProgram(req(), plan, {}, deps(fakeTransport([new Error("boom")])));
    expect(r.poster!.subject).not.toBe("own");
  });

  it("a claude.ai reply: the same reading", () => {
    const ok = checkPlan(draftPlan({ style: "matrix", inks: "night", subject: "none", glyph: "", reason: "" }), req());
    expect(ok.ok && ok.plan.poster).toMatchObject({ on: true, style: "matrix", inks: "night", subject: "none", glyph: "" });
    expect(ok.ok && ok.notes.join()).not.toMatch(/poster/);
    const off = checkPlan(draftPlan({ style: "matrix" }), req({ previous: { ...bare, poster: poster({ on: false }) } }));
    expect(off.ok && off.plan.poster).toMatchObject({ on: false, style: "matrix" });
  });
});

describe("three directions", () => {
  const now = "2026-12-22T00:00:00.000Z";
  it("print three different posters, offline and from Claude, also when it repeats itself", async () => {
    for (const key of ["demo", "ballad", "punk", "citypop", "instrumental"]) {
      const r = { ...auditInput(auditSong(key)), research: null };
      const posters = buildDirections(offlineDirectionSpecs(r), r, { engine: "offline", now }).map((d) => normalizePoster(d.plan.poster)!);
      expect(posters, key).toHaveLength(3);
      expect(new Set(posters.map((p) => p.style)).size, key).toBe(3);
      expect(new Set(posters.map((p) => p.inks)).size, key).toBe(3);
    }
    const r = req();
    const offline = offlineDirectionSpecs(r);
    const same = { style: "billboard", inks: "acid", subject: "none", glyph: "", reason: "" };
    const raw = {
      directions: ["一", "二", "三"].map((name, i) => ({ name: `方向${name}`, palette: [{ hex: "#0a0a10" }, { hex: ["#c02040", "#20c040", "#2040c0"][i] }, { hex: "#f0f0f0" }], poster: i === 2 ? { ...same, style: "wave" } : same })),
    };
    const specs = normalizeDirectionDrafts(raw, r, offline);
    const posters = buildDirections(specs, r, { engine: "claude", now }).map((d) => d.plan.poster!);
    expect(posters[0]).toMatchObject({ style: "billboard", inks: "acid" });
    expect(posters[2].style).toBe("wave");
    expect(new Set(posters.map((p) => p.style)).size).toBe(3);
    expect(new Set(posters.map((p) => p.inks)).size).toBe(3);
    expect(JSON.stringify(jsonOutputFormat(DirectionDraftSchema))).toContain('"poster"');
    expect(DIRECTIONS_SYSTEM).toContain("# 音樂祭看板 poster");
  });

  it("a song whose poster is switched off proposes directions with theirs off", async () => {
    const set = await proposeDirections(req({ previous: { ...bare, poster: poster({ on: false }) } }), {}, free);
    expect(set.directions.every((d) => d.plan.poster?.on === false)).toBe(true);
  });
});


describe("the scene step of a poster song", () => {
  it("asks for the printed model alone, in a request far shorter than the GLSL one", async () => {
    const t = fakeTransport([answer({ sculpture: JSON.stringify(lighthouse), concept: "港口的燈塔。", poster: null })]);
    const r = await designSceneProgram(req(), withIt(), {}, deps(t));
    expect(t.calls).toHaveLength(1);
    const system = systemOf(t);
    expect(system).toBe(POSTER_SCENE_SYSTEM);
    for (const word of ["30 公尺", "兩種油墨", "輪廓", "不用 glow 和 glass", "tone", '"shape"']) expect(system).toContain(word);
    expect(system).not.toContain("vec3 scene");
    expect(system.length + promptOf(t).length).toBeLessThan(SCENE_SYSTEM.length + 20_000);
    expect(promptOf(t)).toContain("style print（網點海報）");
    expect(JSON.stringify(t.calls[0].output_config)).not.toContain("source");
    // the model is the song's own, printed; the design underneath is that model on a backdrop, the drawing kept
    expect(r).toMatchObject({ engine: "claude", model: "m1", poster: { ...poster(), subject: "own" } });
    expect(storedSculpture(r.program.sculpture)?.name).toBe("燈塔");
    expect(r.program).toMatchObject({ engine: "claude", title: "燈塔", enabled: true, concept: "港口的燈塔。" });
    expect(validateProgram(r.program.source).ok).toBe(true);
    expect(r.program.sections.map((s) => s.sectionId)).toEqual(base.sections.map((s) => s.id));
    expect((r.program.replaced as { source: string }).source).toBe(base.sceneProgram!.source);
    expect(DesignPlanSchema.safeParse({ ...bare, sceneProgram: r.program, poster: r.poster }).success).toBe(true);
    expect(jsonOutputFormat(PosterSceneDraftSchema).type).toBe("json_schema");
  });

  it("in production the picture underneath passes the same self-check as a library model's", async () => {
    selfCheckConfig.enabled = true;
    try {
      const r = await designSceneProgram(req(), withIt(), {}, deps(fakeTransport([answer({ sculpture: JSON.stringify(lighthouse), concept: "", poster: null })])));
      expect(r.program.check!.passed).toBeGreaterThanOrEqual(r.program.check!.total - 1);
    } finally {
      selfCheckConfig.enabled = false;
    }
  }, 60_000);

  it("the model format is the doc's, without the paragraphs about a GLSL backdrop", () => {
    expect(modelFormat()).toMatch(/^JSON 格式/);
    expect(modelFormat()).toContain("範例：");
    expect(modelFormat()).not.toContain("source 只畫");
    expect(modelFormat("別的")).toBe("別的");
  });

  it("may correct the style, the inks and the character; a wrong correction is ignored", async () => {
    const run = (p: unknown) => designSceneProgram(req(), withIt(), {}, deps(fakeTransport([answer({ sculpture: JSON.stringify(lighthouse), concept: "", poster: p })])));
    expect((await run({ style: "labels", inks: "taxi", glyph: "燈" })).poster).toEqual(poster({ style: "labels", inks: "taxi", glyph: "燈", subject: "own" }));
    expect((await run({ style: "nope", inks: "nope", glyph: "的" })).poster).toEqual(poster({ subject: "own" }));
  });

  it("a refused model goes back once with the reasons; then the poster keeps what it had", async () => {
    const bad = answer({ sculpture: '{"parts":[{"shape":"teapot"}]}', concept: "", poster: null });
    const t = fakeTransport([bad, answer({ sculpture: JSON.stringify(lighthouse), concept: "", poster: null })]);
    expect((await designSceneProgram(req(), withIt(), {}, deps(t))).poster!.subject).toBe("own");
    expect(promptOf(t, 1)).toContain("teapot");
    for (const script of [[bad, bad], [new Error("boom")], [answer({ sculpture: "piece:ribbon/silver", concept: "", poster: null }), bad]]) {
      const r = await designSceneProgram(req(), withIt(), {}, deps(fakeTransport(script)));
      expect(r).toMatchObject({ engine: "offline", poster: poster() });
      expect(r.program).toEqual(bare.sceneProgram);
    }
    const lib = await designSceneProgram(req(), withIt(), {}, deps(fakeTransport([answer({ sculpture: "library:door", concept: "", poster: null })])));
    expect(lib.poster!.subject).toBe("door");
    expect(lib.program).toEqual(bare.sceneProgram);
  });

  it("a style that prints no picture needs no call; only words that ask for a thing do", async () => {
    for (const p of [poster({ style: "billboard" }), poster({ style: "wave" }), poster({ style: "monolith" }), poster({ style: "concrete", subject: "none" })]) {
      const t = fakeTransport([]);
      const r = await designSceneProgram(req(), { ...bare, poster: p }, {}, deps(t));
      expect(t.calls, p.style).toHaveLength(0);
      expect(r.skipped).toContain("不需要另外做畫面");
      expect(r.program).toEqual(bare.sceneProgram);
      expect(r.poster).toEqual(p);
    }
    const made = () => fakeTransport([answer({ sculpture: JSON.stringify(lighthouse), concept: "", poster: null })]);
    const named = made();
    await designSceneProgram(req(), withIt({ style: "concrete", subject: "umbrella" }), {}, deps(named));
    expect(named.calls).toHaveLength(1);
    const asked = made();
    await designSceneProgram(req({ instruction: "做一座燈塔" }), withIt({ style: "wave", subject: "none" }), {}, deps(asked));
    expect(promptOf(asked)).toContain("做一座燈塔");
  });

  it("a note about something else buys no model and leaves 主角 alone, on every style that prints one", async () => {
    for (const style of ["print", "labels", "collage", "matrix", "showtime", "concrete", "billboard"] as const)
      for (const subject of ["umbrella", "none", "still", "own"] as const) {
        const plan = { ...withIt({ style, subject }), sceneProgram: withModel };
        for (const instruction of ["副歌再亮一點", "更安靜、留白更多", "吉他獨奏再炸一點", "換成秀場招牌", "換成一張撕紙拼貼", "不要雨傘"]) {
          const t = fakeTransport([]);
          const r = await designSceneProgram(req({ instruction }), plan, {}, deps(t));
          expect(t.calls, `${style} ${subject} ${instruction}`).toHaveLength(0);
          expect(r.skipped, `${style} ${subject}`).toBeTruthy();
          expect(r.poster, `${style} ${subject}`).toEqual(plan.poster);
          expect(r.program, `${style} ${subject}`).toEqual(plan.sceneProgram);
        }
        // asked for on its own (steps ["scene"]) it is still not paid for
        const t = fakeTransport([]);
        const r = await designSceneProgram(req({ instruction: "副歌再亮一點" }), plan, {}, deps(t), { redraw: true });
        expect(t.calls).toHaveLength(0);
        expect(r.poster!.subject).toBe(subject);
      }
    // words that ask for a thing are paid for, and so is another direction
    for (const [instruction, style] of [["換成一座燈塔", "print"], ["換一個新方向", "print"], ["做一座燈塔", "billboard"]] as const) {
      const t = fakeTransport([answer({ sculpture: JSON.stringify(lighthouse), concept: "", poster: null })]);
      expect((await designSceneProgram(req({ instruction }), withIt({ style, subject: "none" }), {}, deps(t))).poster!.subject, instruction).toBe("own");
      expect(t.calls, instruction).toHaveLength(1);
    }
  });

  it("「不要立體主角」 and 「不要雕塑」 never ask Claude: nothing is printed, and the picture underneath is a drawn one", async () => {
    const drawing = { ...bare.sceneProgram!, replaced: undefined };
    const model = { ...bare.sceneProgram!, title: "雨傘", sculpture: { library: "umbrella" }, recipe: "model/umbrella/rain#0" };
    const built = { ...model, engine: "claude" as const, sculpture: { data: lighthouse } };
    for (const style of ["print", "matrix", "billboard", "wave"] as const)
      for (const [name, program] of [["a library model", model], ["one that Claude built", built], ["one over a drawing", { ...built, replaced: drawing }]] as const)
        for (const subject of ["own", "umbrella", "none"] as const)
          for (const d of [true, false]) {
            const what = `${style} ${name} ${subject} ${d ? "Claude" : "offline"}`;
            const t = fakeTransport([]);
            const plan = { ...withIt({ style, subject }), sceneProgram: { ...program, enabled: false } };
            const r = await designSceneProgram(req({ instruction: "不要立體主角，主角用畫的" }), plan, {}, d ? deps(t) : free);
            expect(t.calls, what).toHaveLength(0);
            expect(r.skipped, what).toBeUndefined();
            expect(r.poster, what).toEqual(poster({ style, subject: "none" }));
            expect(storedSculpture(r.program.sculpture), what).toBeNull();
            expect(r.program.enabled, what).toBe(false);
            if (program.replaced) expect(r.program.source, what).toBe(drawing.source);
          }
    // nothing left to take away: the step has nothing to do
    const none = await designSceneProgram(req({ instruction: "不要立體主角" }), withIt({ subject: "none" }), {}, deps(fakeTransport([])));
    expect(none.skipped).toContain("沒有立體主角");
    // 雕塑畫面 is never printed: the poster stays, the piece underneath goes
    const piece = { ...bare.sceneProgram!, title: "緞帶", monument: { form: "ribbon", material: "silver" }, recipe: "piece/ribbon/silver#0" };
    const t = fakeTransport([]);
    const r = await designSceneProgram(req({ instruction: "不要雕塑，主角用畫的" }), { ...withIt({ subject: "umbrella" }), sceneProgram: piece }, {}, deps(t));
    expect(t.calls).toHaveLength(0);
    expect(r.poster).toEqual(poster({ subject: "umbrella" }));
    expect(r.program.monument ?? null).toBeNull();
  });

  it("「重新產生畫面」 without Claude arranges the sheets anew and never throws a written model away", async () => {
    const r = await designSceneProgram(req(), withIt(), {}, free, { salt: 1, redraw: true });
    expect(r.poster!.vary).toBe(4);
    const own = { ...withIt({ subject: "own" }), sceneProgram: { ...bare.sceneProgram!, engine: "claude" as const, sculpture: { data: lighthouse } } };
    const kept = await designSceneProgram(req(), own, {}, free, { salt: 1, redraw: true });
    expect(kept.program).toEqual(own.sceneProgram);
    expect(kept.poster).toEqual({ ...own.poster, vary: 4 });
  });

  it("an instruction hands back the model it is about; with the poster off the GLSL picture is asked for", async () => {
    const own = { ...withIt({ subject: "own" }), sceneProgram: { ...bare.sceneProgram!, sculpture: { data: lighthouse } } };
    expect(buildPosterScenePrompt(req({ instruction: "矮一點" }), own, poster())).toContain('"name":"燈塔"');
    const t = fakeTransport([new Error("stop here")]);
    const r = await designSceneProgram(req(), withIt({ on: false }), {}, deps(t));
    expect(systemOf(t)).toBe(SCENE_SYSTEM);
    expect(r.poster).toBeUndefined();
  });
});

describe("看成品 of a poster", () => {
  const frames: SceneReviewFrame[] = [{ state: "chorus", sectionId: base.sections.find((s) => s.kind === "chorus")!.id, t: 30, image: { mediaType: "image/jpeg", data: "/9j/AAAA" } }];
  const look = (body: unknown, plan = withIt()) => {
    const t = fakeTransport([body instanceof Error ? body : answer(body)]);
    return reviewPoster(req(), plan, frames, {}, deps(t)).then((r) => ({ ...r, t }));
  };

  it("asks about the printed sheets, in its own short prompt", async () => {
    const { t, program, poster: p } = await look({ seen: "字很大。", verdict: "keep", notes: "一眼就讀得到。", poster: null });
    expect(systemOf(t)).toBe(POSTER_REVIEW_SYSTEM);
    const content = t.calls[0].messages[0].content as Array<{ type: string }>;
    expect(content.map((c) => c.type)).toEqual(["text", "image", "text"]);
    expect(promptOf(t)).toContain("style print（網點海報）、inks ember（橘火）、subject tram、glyph「歌」、vary 3");
    expect(promptOf(t)).toContain('subject 不能填 "own"');
    expect(promptOf(t)).not.toContain("vec3 scene");
    expect(jsonOutputFormat(PosterReviewDraftSchema).type).toBe("json_schema");
    expect(p).toEqual(poster());
    expect(program).toEqual({ ...bare.sceneProgram, review: expect.objectContaining({ verdict: "keep", notes: "一眼就讀得到。", frames: 1, model: "m1" }) });
  });

  it("changes the four choices once, never the program; a choice that does not exist is not one", async () => {
    const r = await look({ seen: "", verdict: "revise", notes: "桃紅太吵，換成海與珊瑚。", poster: { style: "print", inks: "teal", subject: "umbrella", vary: 12 } });
    expect(r.poster).toEqual(poster({ inks: "teal", subject: "umbrella", vary: 12 }));
    expect(r.program).toEqual({ ...bare.sceneProgram, review: expect.objectContaining({ verdict: "revised", notes: "桃紅太吵，換成海與珊瑚。" }) });
    const none = await look({ seen: "還好。", verdict: "revise", notes: "", poster: { style: "disco", inks: "??", subject: "own", vary: 3 } });
    expect(none.poster).toEqual(poster());
    expect(none.program.review!.verdict).toBe("keep");
    expect((await look({ seen: "", verdict: "keep", notes: "", poster: { style: "wave", inks: "teal", subject: "none", vary: 1 } })).poster).toEqual(poster());
  });

  it("a failed turn is recorded, and nothing changes", async () => {
    const r = await look(new Error("overloaded"));
    expect(r.poster).toEqual(poster());
    expect(r.program.review).toMatchObject({ verdict: "failed", notes: expect.stringMatching(/^看成品沒有完成：/) });
    await expect(reviewPoster(req(), bare, frames, {}, free)).rejects.toThrow("沒有看板");
  });
});

it("the library card of a poster song wears its inks, under the stored plan's hash", () => {
  const input = demoInput();
  const card = (plan: DesignPlan) => frameThumb({ plan, meta: input.meta, analysis: input.analysis, lyrics: input.lyrics } as never)!;
  const plan = withIt();
  const printed = card(plan);
  const design = card(bare).url;
  expect(printed).toMatchObject({ kind: "frame", plan: planHash(plan) });
  expect(printed.url).not.toBe(design);
  expect(card(withIt({ on: false })).url).toBe(design);
}, 30_000);
