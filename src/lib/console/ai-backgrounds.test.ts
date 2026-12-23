import { describe, expect, it } from "vitest";
import { defaultOutput } from "@/lib/output";
import type { Asset, DesignPlan, ProjectOutput } from "@/lib/types";
import { aiStills, anyStillOn, errorText, stillsCanShow, stillsGate, stillsGateNote, stillsTileSub, withStillsOnStage } from "./ai-backgrounds";

function asset(id: string, extra: Partial<Asset> = {}): Asset {
  return { id, kind: "image", name: id, mimeType: "image/jpeg", file: `${id}.jpg`, width: 1536, height: 864, bytes: 1000, createdAt: "2026-01-01T00:00:00.000Z", ...extra };
}

const still = (id: string, extra: Partial<Asset> = {}) => asset(id, { origin: "ai-background", tags: ["AI 生成"], ...extra });

function output(safety: Partial<NonNullable<ProjectOutput["safety"]>>): ProjectOutput {
  const base = defaultOutput();
  return { ...base, safety: { ...base.safety!, ...safety } };
}

describe("AI 背景圖 on the operator's side", () => {
  it("takes stills by origin, never by the tag", () => {
    const list = [asset("up1", { tags: ["AI 生成"] }), still("ai1"), asset("logo", { kind: "logo" }), still("ai2", { stageOff: true })];
    expect(aiStills(list).map((a) => a.id)).toEqual(["ai1", "ai2"]);
    expect(aiStills(undefined)).toEqual([]);
  });

  it("stills show only with LED safety and its flash limiter on (old files default to on)", () => {
    expect(stillsCanShow({ output: defaultOutput() })).toBe(true);
    expect(stillsCanShow({ output: undefined as unknown as ProjectOutput })).toBe(true);
    expect(stillsCanShow({ output: output({ enabled: false }) })).toBe(false);
    expect(stillsCanShow({ output: output({ flashLimit: false }) })).toBe(false);
    expect(stillsGate({ output: output({ enabled: false }) })).toBe("safety-off");
    expect(stillsGate({ output: output({ flashLimit: false }) })).toBe("flash-off");
    expect(stillsGate({ output: defaultOutput() })).toBe("open");
  });

  it("the tile's sub-line counts the stills on stage, or says why none show", () => {
    const assets = [still("a"), still("b", { stageOff: true }), still("c"), asset("x")];
    expect(stillsTileSub({ output: defaultOutput(), assets })).toBe("已開啟・2 張");
    expect(stillsTileSub({ output: defaultOutput(), assets: withStillsOnStage(assets, false) })).toBe("已關閉");
    expect(stillsTileSub({ output: output({ flashLimit: false }), assets })).toBe("閃爍限制關閉時不顯示");
    expect(stillsTileSub({ output: output({ enabled: false }), assets })).toBe("LED 安全關閉時不顯示");
  });

  it("a 雕塑畫面 that is on hides them, and the note says what brings them back", () => {
    const plan = (enabled: boolean, monument: unknown) => ({ sections: [], sceneProgram: { version: 1, engine: "offline", title: "", concept: "", source: "x", sections: [], enabled, monument } }) as unknown as DesignPlan;
    const on = { output: defaultOutput(), plan: plan(true, { form: "ribbon" }), assets: [still("a")] };
    expect(stillsGate(on)).toBe("piece");
    expect(stillsCanShow(on)).toBe(false);
    expect(stillsTileSub(on)).toBe("雕塑畫面開著時不顯示");
    expect(stillsGateNote(on)!.until).toContain("雕塑畫面");
    // switched off, or another picture: they show. LED safety off is the first reason to give
    expect(stillsGateNote({ ...on, plan: plan(false, { form: "ribbon" }) })).toBeNull();
    expect(stillsGateNote({ ...on, plan: plan(true, undefined) })).toBeNull();
    expect(stillsGate({ ...on, output: output({ enabled: false }) })).toBe("safety-off");
    expect(stillsGateNote({ output: output({ flashLimit: false }) })!.until).toContain("LED");
  });

  it("a 音樂祭看板 on the wall hides them, over a 雕塑畫面 too", () => {
    const plan = (on: boolean, subject = "own") => ({ sections: [], poster: { on, style: "print", inks: "ember", subject, glyph: "", vary: 0 }, sceneProgram: { source: "x", sections: [], enabled: true, monument: { form: "ribbon" } } }) as unknown as DesignPlan;
    const song = { output: defaultOutput(), plan: plan(true), assets: [still("a")] };
    expect(stillsGate(song)).toBe("poster");
    expect(stillsTileSub(song)).toBe("音樂祭看板開著時不顯示");
    expect(stillsGateNote(song)!.until).toContain("電影感");
    expect(stillsGate({ ...song, plan: plan(false) })).toBe("piece");
    // …unless it is what the poster prints
    const printed = { ...song, plan: plan(true, "still") };
    expect(stillsCanShow(printed)).toBe(true);
    expect(stillsTileSub(printed)).toBe("已開啟・1 張");
    expect(stillsGateNote(printed)).toBeNull();
    expect(stillsGate({ ...printed, output: output({ flashLimit: false }) })).toBe("flash-off");
  });

  it("before a still is paid for that will not show, the question gives the real reason", () => {
    const plan = (over: object) => ({ sections: [], ...over }) as unknown as DesignPlan;
    const poster = stillsGateNote({ output: defaultOutput(), plan: plan({ poster: { on: true, style: "print", inks: "ember", subject: "none", glyph: "", vary: 0 } }) })!;
    expect(poster.title).toMatch(/^牆上是看板/);
    expect(poster.until).toContain("主角換成「AI 背景圖」");
    const piece = stillsGateNote({ output: defaultOutput(), plan: plan({ sceneProgram: { source: "x", sections: [], enabled: true, monument: { form: "ribbon" } } }) })!;
    expect(piece.title).toMatch(/雕塑/);
    for (const gate of [poster, piece]) expect(gate.title + gate.note + gate.until).not.toContain("LED");
    expect(stillsGateNote({ output: output({ enabled: false }) })!.title).toBe("LED 安全保護關閉中，仍要生成？");
  });

  it("switches every still on or off and leaves other assets alone", () => {
    const up = asset("x");
    const assets = [still("a"), up, still("b", { stageOff: true })];
    expect(anyStillOn(assets)).toBe(true);
    const off = withStillsOnStage(assets, false);
    expect(off.map((a) => a.stageOff)).toEqual([true, undefined, true]);
    expect(off[1]).toBe(up);
    expect(off[2]).toBe(assets[2]); // already off: same object
    expect(anyStillOn(off)).toBe(false);
    const on = withStillsOnStage(off, true);
    expect(on.every((a) => !("stageOff" in a))).toBe(true);
  });

  it("error text is Traditional Chinese: the server's sentence, a connection line, or the fallback", () => {
    expect(errorText(new Error("這首歌正在生成一張背景圖，請等它完成。"), "x")).toBe("這首歌正在生成一張背景圖，請等它完成。");
    expect(errorText(new Error("502 Bad Gateway"), "儲存失敗")).toBe("儲存失敗");
    expect(errorText(new SyntaxError("Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON"), "儲存失敗")).toBe("儲存失敗");
    expect(errorText(new TypeError("Failed to fetch"), "x")).toBe("無法連線到伺服器，請確認網路後再試。");
    expect(errorText(null, "儲存失敗")).toBe("儲存失敗");
  });
});
