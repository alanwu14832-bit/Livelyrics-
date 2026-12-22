// 立體主角 (round 41): which model a song gets, what an instruction can ask for, and Claude writing one.

import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { validateProgram } from "@/lib/stage/program/validate";
import { setSource } from "@/lib/stage/sculpture/sets";
import { storedSculpture } from "@/lib/stage/sculpture/stored";
import type { RecentLook } from "@/lib/types";
import { analyzeFindings } from "./findings";
import { designSceneProgram, offlineDesign, sceneEffort, sceneModelName } from "./index";
import { lookOfPlan } from "./recent";
import { buildScenePrompt, composerSalt, offlineSceneProgram, programFromDraft, redrawSalt, sculptureFromDraft } from "./scene-program";
import { rankSculptures, sculptureWish, wallSculpture } from "./sculpture-choice";
import { AUDIT_SONGS, auditInput } from "./testing/audit-songs";
import { fakeTransport, message, text } from "./testing/fake-claude";

const song = (key: string) => auditInput(AUDIT_SONGS.find((s) => s.key === key)!);
const withLines = (lines: string[], base = song("ballad")) => ({ ...base, lyrics: { ...base.lyrics!, lines: lines.map((t, i) => ({ ...base.lyrics!.lines[0], id: `l${i}`, text: t, start: 6 + i * 6, end: 11 + i * 6 })) } });
const model = (r: { recipe?: string } | null | undefined) => /^model\/([a-z-]+)/.exec(r?.recipe ?? "")?.[1] ?? null;

describe("what an instruction asks for", () => {
  it.each([
    ["把主角換成一個沙漏", "named", "hourglass"],
    ["用一把雨傘", "named", "umbrella"],
    ["我想要熱氣球的感覺", "named", "balloon"],
    ["主角改成一扇門", "named", "door"],
    ["use a guitar", "named", "guitar"],
    ["替這首歌做一個立體主角", "any", undefined],
    ["不要立體主角，主角用畫的", "none", undefined],
    ["拿掉這個 3D 模型", "none", undefined],
    ["更安靜、留白更多", null, undefined],
    ["橋段換一個完全不同的規則", null, undefined],
    ["要更專門、更貼近封面", null, undefined],
    ["", null, undefined],
  ])("「%s」 → %s %s", (t, kind, id) => {
    expect(sculptureWish(t)).toEqual(id ? { kind, id } : { kind });
  });
});

describe("the choice", () => {
  it("follows the strongest image of the lyric", () => {
    const top = (lines: string[]) => rankSculptures(analyzeFindings(withLines(lines)))[0].id;
    expect(top(["窗外的雨還在下", "雨下了一整夜", "淋著雨走回家"])).toBe("umbrella");
    expect(top(["火車開往南方", "末班車的月台", "列車經過了田野"])).toBe("tram");
    expect(top(["我的心跳還在", "心碎了一地", "聽見你的心"])).toBe("heart");
    expect(top(["掙脫這條鎖鏈", "枷鎖鎖不住我", "打破牢籠"])).toBe("padlock");
  });

  it("does not hang the same thing in two songs of a library when another fits", () => {
    const f = analyzeFindings(song("ballad"));
    const first = rankSculptures(f)[0].id;
    const looks: RecentLook[] = [{ form: "model", texture: first }];
    expect(rankSculptures(f, { looks })[0].id).not.toBe(first);
  });

  it("a song that speaks of death gets something quiet, whatever its genre", () => {
    const f = analyzeFindings(song("punk"));
    for (const { id } of rankSculptures(f, { dark: true })) expect(["padlock", "mirror-ball", "neon", "balloon", "heart", "door"]).not.toContain(id);
  });

  it("「重新產生畫面」 walks two models and a drawn wall, never the same model twice in a row", () => {
    const f = analyzeFindings(song("ballad"));
    const walk = [0, 1, 2, 3, 4, 5, 6].map((salt) => wallSculpture(f, { seed: 1, salt }));
    expect(walk.filter((x) => x === null)).toHaveLength(2);
    walk.slice(1).forEach((x, i) => x && expect(x).not.toBe(walk[i]));
    expect(wallSculpture(f, { seed: 1, salt: 0, instruction: "不要立體主角" })).toBeNull();
    expect(wallSculpture(f, { seed: 1, salt: 0, instruction: "換成沙漏" })).toBe("hourglass");
  });
});

describe("the offline designer", () => {
  it("stands the song's own image in its picture, names it, and records it for the library's rotation", () => {
    const req = song("ballad");
    const plan = offlineDesign(req);
    // (the unit tests draw the older forms unless they ask: src/test-setup.ts)
    expect(model(plan.sceneProgram)).toBeNull();
    const p = offlineSceneProgram(req, plan, 0, undefined, { models: true });
    expect(model(p)).toBe("umbrella");
    expect(p.title).toBe("雨傘");
    expect(storedSculpture(p.sculpture)?.name).toBe("雨傘");
    expect(validateProgram(p.source).ok).toBe(true);
    expect(composerSalt(p)).toBe(0);
    expect(lookOfPlan({ ...plan, sceneProgram: p })).toMatchObject({ form: "model", texture: "umbrella" });
  });

  it("an instruction chooses: a named thing, a drawn wall, or a place with depth", () => {
    const req = song("ballad");
    const plan = offlineDesign(req);
    const ask = (instruction: string, salt = 0) => offlineSceneProgram({ ...req, instruction }, plan, salt, undefined, { models: true });
    expect(model(ask("換成一架鋼琴"))).toBe("keys");
    expect(model(ask("不要立體主角，主角用畫的"))).toBeNull();
    expect(model(ask("平面一點"))).toBeNull();
    expect(["hall", "gate", "spheres", "blocks"]).toContain(ask("要有立體空間感").recipe!.split("/")[0]);
  });

  it("the self-check tunes a model like any drawn form", () => {
    const req = song("ballad");
    const plan = offlineDesign(req);
    const p = offlineSceneProgram(req, plan, 0, undefined, { models: true, check: true });
    expect(p.check).toBeTruthy();
    expect(p.check!.passed).toBeGreaterThanOrEqual(p.check!.total - 1);
    expect(p.check!.checks.filter((c) => !c.ok).map((c) => c.id)).not.toContain("words-dark");
  });

  it("a redraw of a song that wears a model never comes back with the same model", () => {
    const req = song("ballad");
    const plan = offlineDesign(req);
    const worn = offlineSceneProgram(req, plan, 0, undefined, { models: true });
    expect(redrawSalt(req, { ...plan, sceneProgram: worn }, 1)).toBeGreaterThanOrEqual(1);
  });
});

describe("Claude writes one", () => {
  const req = { ...song("ballad"), research: null };
  // round 43: the song shows its design (電影感); a poster song's own request is poster-designer.test.ts's
  const plan = { ...offlineDesign(req), poster: undefined };
  const lighthouse = { name: "燈塔", materials: { wall: { color: "ink", kind: "matte", tone: 0.6 }, lamp: { color: "acc", kind: "glow", tone: 1, glow: 1.5 } }, parts: [{ shape: "cylinder", mat: "wall", r: 0.5, top: 0.34, h: 2.2 }, { shape: "sphere", mat: "lamp", r: 0.24, at: [0, 2.4, 0], move: { kind: "open", from: 0.6, scale: 1.2 } }] };
  const draft = (sculpture: unknown, source = setSource("sea")) => JSON.stringify({ title: "燈塔", concept: "一座燈塔。", rationale: "等人。", sculpture, source, keyMoment: null, sections: plan.sections.map((s) => ({ sectionId: s.id, mode: s.kind === "chorus" ? 2 : 0, params: s.kind === "chorus" ? [0.85, 0.7, 0.8, 0.7] : [0.3, 0.3, 0.4, 0.4], zone: { x: 0.07, y: 0.18, w: 0.42, h: 0.56 }, relation: "plain", note: "燈塔" })) });
  const deps = (t: ReturnType<typeof fakeTransport>) => ({ transport: t, configured: true, model: "claude-opus-5-6" });

  it("reads the field: nothing, a library model, a model of its own, or a refusal with the reasons", () => {
    expect(sculptureFromDraft(null)).toEqual({ sculpture: null, errors: [] });
    expect(sculptureFromDraft("null")).toEqual({ sculpture: null, errors: [] });
    expect(sculptureFromDraft("library:door")).toEqual({ sculpture: { library: "door" }, errors: [] });
    expect(sculptureFromDraft("library:unicorn").errors[0]).toContain("unicorn");
    expect(sculptureFromDraft("```json\n" + JSON.stringify(lighthouse) + "\n```").sculpture?.data).toEqual(lighthouse);
    expect(sculptureFromDraft('{"parts":[{"shape":"teapot"}]}').errors[0]).toContain("teapot");
  });

  it("the prompt teaches the format, lists the library and hands back the model under revision", () => {
    const prompt = buildScenePrompt(req, plan);
    expect(prompt).toContain("# 立體主角");
    expect(prompt).toContain("lantern 紙燈籠");
    const own = programFromDraft(JSON.parse(draft(JSON.stringify(lighthouse))), plan, { model: "m", now: new Date(0) });
    expect(own.errors).toEqual([]);
    expect(buildScenePrompt(req, plan, { previous: own.program })).toContain('"name":"燈塔"');
  });

  it("the model is kept with the program; a refused one goes back with the reasons for one repair turn", async () => {
    const bad = JSON.stringify({ parts: [{ shape: "teapot" }] });
    const t = fakeTransport([message([text(draft(bad))], "end_turn"), message([text(draft(JSON.stringify(lighthouse)))], "end_turn"), message([text(draft(JSON.stringify(lighthouse)))], "end_turn")]);
    const r = await designSceneProgram(req, plan, {}, deps(t));
    expect(r.engine).toBe("claude");
    expect(storedSculpture(r.program.sculpture)?.name).toBe("燈塔");
    expect(JSON.stringify(t.calls[1].messages)).toContain("teapot");
    const call = t.calls[0] as unknown as { model: string; max_tokens: number; output_config: { effort: string } };
    expect(call.model).toBe("claude-opus-5-6");
    expect(call.output_config.effort).toBe("medium");
    expect(call.max_tokens).toBeGreaterThanOrEqual(48_000);
  });

  it("an answer that never matched the schema is a failure, not half a picture", async () => {
    const t = fakeTransport([message([text('{"title":"燈')], "schema_enforcement_failed" as never)]);
    const logs: string[] = [];
    const r = await designSceneProgram(req, plan, { onLog: (m) => logs.push(m) }, deps(t));
    expect(r.engine).toBe("offline");
    expect(logs.join()).toContain("沒有照格式輸出");
  });

  it("an account that may not use Opus 5.6 still gets its picture from Claude, on the design model", async () => {
    const api = (Cls: typeof Anthropic.BadRequestError | typeof Anthropic.NotFoundError, status: number, message: string) =>
      new Cls(status as never, { type: "error", error: { type: "invalid_request_error", message } }, message, new Headers());
    const run = async (refusal: Error) => {
      const t = fakeTransport([message([text(draft("library:door"))], "end_turn"), message([text(draft("library:door"))], "end_turn")]);
      const asked: string[] = [];
      const logs: string[] = [];
      const stream: typeof t.stream = async (params, ...rest) => {
        asked.push(params.model);
        if (params.model === "claude-opus-5-6") throw refusal;
        return t.stream(params, ...rest);
      };
      const r = await designSceneProgram(req, plan, { onLog: (m) => logs.push(m) }, { transport: { ...t, stream }, configured: true });
      return { r, asked, logs: logs.join("\n") };
    };
    const kept = await run(api(Anthropic.BadRequestError, 400, "In order to access this model, your organization or workspace must have data retention enabled."));
    expect(kept.r.engine).toBe("claude");
    expect(kept.r.program.sculpture).toEqual({ library: "door" });
    // refused once, then every call of the step goes to the design model
    expect(kept.asked.slice(0, 2)).toEqual(["claude-opus-5-6", "claude-sonnet-5-5"]);
    expect(kept.asked.slice(1).every((m) => m === "claude-sonnet-5-5")).toBe(true);
    expect(kept.logs).toContain("30 天資料保留");
    expect((await run(api(Anthropic.NotFoundError, 404, "model: claude-opus-5-6"))).r.engine).toBe("claude");
    // any other fault is what it was: the offline composer, no second bill
    const other = await run(api(Anthropic.BadRequestError, 400, "messages: too long"));
    expect(other.r.engine).toBe("offline");
    expect(other.asked).toEqual(["claude-opus-5-6"]);
  });

  it("only this step runs on Opus 5.6; an operator's own choice of model wins", () => {
    expect(sceneModelName({})).toBe("claude-opus-5-6");
    expect(sceneModelName({ LIVELYRICS_MODEL: "claude-sonnet-5-5" })).toBe("claude-sonnet-5-5");
    expect(sceneModelName({ LIVELYRICS_MODEL: "claude-sonnet-5-5", LIVELYRICS_SCENE_MODEL: " claude-opus-5-5 " })).toBe("claude-opus-5-5");
    expect(sceneEffort("claude-opus-5-6")).toBe("medium");
    expect(sceneEffort("claude-opus-5-5")).toBe("high");
  });
});
