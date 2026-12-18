// 「請設計師挑一張」: what is and is not sent to Claude, the strict reading of its answer, the song's
// pick state (lease, restore, stale detection), who may ask, the job and the route.

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/projects/[id]/ai-backgrounds/route";
import { maxDuration, POST } from "@/app/api/projects/[id]/ai-backgrounds/pick/route";
import { isAiStill, MAX_PICK_IMAGE_BYTES, PICK_NOTE_MAX, PICK_SUMMARY_MAX, pickIsCurrent, type AiBackgroundPick, type AiBackgroundResponse } from "@/lib/ai-background";
import type { Asset, DesignPlan, Project } from "@/lib/types";
import { generateOneBackground } from "./ai-background-job";
import { PICK_BUSY_MESSAGE, pickRefusal, pickSendable, pickServerRefusal, pickStatus, runBackgroundPick } from "./ai-background-pick";
import { pickLease, pickResult, pickRunning, restorePickState, setPickLease, setPickResult } from "./ai-background-pick-state";
import type { BackgroundProvider } from "./ai-background-provider";
import { readBackgroundState, writeBackgroundState } from "./ai-background-state";
import { buildPickPrompt, parsePickAnswer, PICK_SYSTEM, pickAnswerSchema, pickBrief, pickContent, privateWords, type PickStill } from "./designer/background-pick";
import { offlineDesign } from "./designer/offline";
import { jsonOutputFormat } from "./designer/output-schema";
import { auditInput, auditSong } from "./designer/testing/audit-songs";
import { fakeTransport, message, refusalDetails, text } from "./designer/testing/fake-claude";
import { assetPath, createProject, getProject, removeAsset, updateProject } from "./storage";
import { encodePng } from "./thumb";

const TITLE = "末班車的窗";
const ARTIST = "霧港少年";
const BAND = "霧港樂團";
const ALBUM = "海線紀事";
const base = auditInput(auditSong("citypop"));
const input = { ...base, meta: { ...base.meta, title: TITLE, artist: ARTIST, album: ALBUM } };
const LYRIC = input.lyrics.lines.map((l) => l.text.trim()).find((t) => Array.from(t).length >= 6)!;
const offline = offlineDesign(input);
/** A plan whose own prose quotes the song: the title, the artist, the band, the album and a lyric line. */
const plan: DesignPlan = {
  ...offline,
  keyVisual: {
    ...offline.keyVisual,
    concept: `《${TITLE}》是${ARTIST}（${BAND}）在《${ALBUM}》裡最安靜的一首：一扇起霧的車窗，窗外的路燈一盞一盞往後退。「${LYRIC}」那一句，畫面只留一道光。`,
    moodKeywords: ["深夜", `${TITLE}的霧`, "潮濕"],
    motifs: ["車窗", `${ARTIST}的路燈`],
    palette: offline.keyVisual.palette.map((p, i) => (i === 1 ? { ...p, name: `${BAND}藍` } : p)),
  },
};

const png = (fill: number) => encodePng(64, 36, new Uint8Array(64 * 36 * 3).fill(fill));
const NOW = new Date("2026-12-18T08:00:00.000Z");

let root: string | undefined;
let logs: string[];

beforeEach(() => {
  logs = [];
  for (const level of ["error", "warn", "info", "log"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
  }
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (root) await fs.rm(root, { recursive: true, force: true });
  root = undefined;
  // nothing of the song reaches the server log
  for (const line of logs) for (const word of [TITLE, ARTIST, BAND, LYRIC]) expect(line).not.toContain(word);
});

/** A designed song keeping `stills` generated backgrounds (each a different picture). */
async function makeSong(stills = 3): Promise<Project> {
  root = await fs.mkdtemp(path.join(tmpdir(), "livelyrics-pick-"));
  vi.stubEnv("LIVELYRICS_DATA_DIR", root);
  vi.stubEnv("LIVELYRICS_STORAGE", "local");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("LIVELYRICS_PASSWORD", "");
  vi.stubEnv("LIVELYRICS_VISUAL_REVIEW", "");
  const tempPath = path.join(root, "audio.part");
  await fs.writeFile(tempPath, "mock audio");
  const created = await createProject({ meta: input.meta, analysis: input.analysis, audio: { tempPath, ext: "wav" } });
  let project = await updateProject(created.id, (p) => {
    p.lyrics = input.lyrics;
    p.plan = plan;
    p.status = "ready";
  });
  for (let i = 0; i < stills; i++) {
    const provider: BackgroundProvider = { name: "gemini", generate: async () => ({ bytes: png(40 + i * 30), fileName: "stage.png", width: 64, height: 36, model: "stub-model" }) };
    project = (await generateOneBackground(project.id, i, provider)).project;
  }
  return project;
}

const stillsOf = (project: Pick<Project, "assets">) => project.assets.filter(isAiStill);
const stored = async (id: string) => (await getProject(id))!;
const answer = (body: unknown) => message([text(typeof body === "string" ? body : JSON.stringify(body))], "end_turn", { model: "m1" });
const deps = (t: ReturnType<typeof fakeTransport>) => ({ transport: t, configured: true, model: "m1", now: () => NOW });
/** A well-formed answer about `ids`: the second is recommended, the last is not worth keeping. */
const verdictFor = (ids: readonly string[]) => ({
  best: ids[1],
  verdicts: ids.map((id, i) => ({ id, keep: i !== ids.length - 1, note: i === 1 ? "暗部乾淨，下方留給歌詞的空間最完整。" : i === ids.length - 1 ? "亮的細節鋪滿整張，字會被吃掉。" : "構圖可以，但光的位置壓到歌詞。" })),
  summary: "第二張的明暗最單純，歌詞站得住，也最像這首歌的世界。",
});

type Block = { type: string; text?: string; source?: { type: string; media_type: string; data: string } };
const sentContent = (t: ReturnType<typeof fakeTransport>, call = 0) => t.calls[call].messages[0].content as Block[];

describe("what is sent (the brief and the prompt)", () => {
  const project = { meta: input.meta, lyrics: input.lyrics, plan } as Pick<Project, "meta" | "lyrics" | "plan">;

  it("takes the song's own words out of the plan's prose: title, artist, band, album and lyric lines", () => {
    const brief = pickBrief(project, { shape: "landscape", names: [BAND] });
    for (const word of [TITLE, ARTIST, BAND, ALBUM, LYRIC]) expect(JSON.stringify(brief)).not.toContain(word);
    // the picture the concept describes stays
    expect(brief.concept).toContain("一扇起霧的車窗");
    expect(brief.concept).toContain("這首歌");
    expect(brief.concept).not.toMatch(/[《〈]這首歌/);
    // a mood word, motif or colour name that names the song is left out, the others stay
    expect(brief.mood).toEqual(["深夜", "潮濕"]);
    expect(brief.motifs).toEqual(["車窗"]);
    expect(brief.palette).toHaveLength(Math.min(6, plan.keyVisual.palette.length));
    expect(brief.palette[1]).toMatchObject({ hex: plan.keyVisual.palette[1].hex.toLowerCase(), name: "" });
    expect(brief.palette[0].name).toBe(plan.keyVisual.palette[0].name);
    expect(Array.from(brief.concept).length).toBeLessThanOrEqual(300);
  });

  it("a quoted hook, a phrase of a line and a quoted lyric word go too; what the lyrics do not hold stays", () => {
    const lines = ["夜色慢慢落在城市的邊緣", "Hey 跟著我唱", "Cut me open, let me bleed"].map((t, i) => ({ ...input.lyrics.lines[0], id: `l${i}`, text: t }));
    const words = privateWords({ meta: { ...input.meta, title: "", artist: "" }, lyrics: { ...input.lyrics, lines } });
    expect(words.scrub("「跟著我唱」：牆上只有幾道繞著一顆星的軌道。顏色從歌裡的「夜色」來，不是「晨光」。")).toBe("（歌詞）：牆上只有幾道繞著一顆星的軌道。顏色從歌裡的（歌詞）來，不是「晨光」。");
    expect(words.scrub("副歌的跟著我唱像一道浪，夜色很深")).toBe("副歌的（歌詞）像一道浪，夜色很深");
    expect(words.scrub("a wall that says let me bleed, with an open sky")).toBe("a wall that says （歌詞）, with an open sky");
    expect(words.has("跟著我唱的浪")).toBe(true);
    expect(words.has("城市的邊緣")).toBe(true);
    expect(words.has("「夜色」")).toBe(true);
    expect(words.has("夜色")).toBe(false);
    expect(words.has("入夜的城市燈火")).toBe(false);
  });

  it("short names and short lines are ordinary words and stay", () => {
    const words = privateWords({ meta: { ...input.meta, title: "夜", artist: "光" }, lyrics: { ...input.lyrics, lines: [{ ...input.lyrics.lines[0], text: "啊啊" }] } });
    expect(words.scrub("夜裡的光，啊啊")).toBe("夜裡的光，啊啊");
    expect(privateWords({ meta: { ...input.meta, title: "Night Bus", artist: "" }, lyrics: input.lyrics }).scrub("the NIGHT BUS window")).toBe("the 這首歌 window");
  });

  it("the prompt says what the picture is for and names the stills by id only", () => {
    const brief = pickBrief(project, { shape: "portrait", names: [BAND] });
    const prompt = buildPickPrompt(brief, ["aaaaaaaaaaaa", "bbbbbbbbbbbb"]);
    expect(prompt).toContain("# 這首歌的設計（摘要）");
    expect(prompt).toContain(`- 主視覺概念：${brief.concept}`);
    expect(prompt).toContain("- 情緒：深夜、潮濕");
    expect(prompt).toContain("- 母題：車窗");
    expect(prompt).toContain(plan.keyVisual.palette[0].hex.toLowerCase());
    expect(prompt).toContain("- 畫布：9:16 直式");
    // how a still is used on stage
    expect(prompt).toContain("LED 牆或投影幕");
    expect(prompt).toContain("歌詞會疊在圖的上面");
    expect(prompt).toContain("平靜、偏暗的空間");
    expect(prompt).toContain("文字、人臉、商標");
    expect(prompt).toContain("細碎的高對比細節");
    // the stills and the answer's form
    expect(prompt).toContain("- 背景圖 1（id aaaaaaaaaaaa）");
    expect(prompt).toContain("- 背景圖 2（id bbbbbbbbbbbb）");
    expect(prompt).toContain("best、verdicts、summary");
    expect(prompt).toContain(`${PICK_NOTE_MAX} 個字以內`);
    expect(prompt).toContain(`${PICK_SUMMARY_MAX} 個字以內`);
    for (const word of [TITLE, ARTIST, BAND, ALBUM, LYRIC, "AI 背景圖"]) expect(prompt).not.toContain(word);
    for (const line of input.lyrics.lines) if (Array.from(line.text.trim()).length >= 4) expect(prompt).not.toContain(line.text.trim());
    expect(PICK_SYSTEM).toContain("只輸出 JSON");
  });

  it("round 36: says how the stills are used on stage, as the dim texture or as the main picture", () => {
    const ids = ["aaaaaaaaaaaa", "bbbbbbbbbbbb"];
    const base = { meta: input.meta, lyrics: input.lyrics, plan: null };
    const texture = buildPickPrompt(pickBrief(base), ids);
    const plate = buildPickPrompt(pickBrief(base, { plate: true }), ids);
    expect(pickBrief(base).plate).toBeUndefined();
    expect(texture).toContain("舞台只取它的明暗");
    expect(texture).not.toContain("主畫面");
    expect(plate).toContain("是歌詞以外的主畫面");
    expect(plate).not.toContain("舞台只取它的明暗");
    // the words still need their calm place in both
    for (const prompt of [texture, plate]) expect(prompt).toContain("歌詞會疊在圖的上面");
  });

  it("a plan with nothing to say still makes a prompt", () => {
    const prompt = buildPickPrompt(pickBrief({ meta: input.meta, lyrics: input.lyrics, plan: null }), ["a", "b"]);
    expect(prompt).not.toContain("主視覺概念");
    expect(prompt).toContain("- 畫布：16:9 橫式");
    expect(prompt).not.toMatch(/\n\n\n/);
  });

  it("each still goes as an image block under its label; the schema holds the answer to the ids", () => {
    const stills: PickStill[] = [
      { id: "aaaaaaaaaaaa", image: { mediaType: "image/png", data: "AAAA" } },
      { id: "bbbbbbbbbbbb", image: { mediaType: "image/webp", data: "BBBB" } },
    ];
    expect(pickContent(stills)).toEqual([
      { type: "text", text: "背景圖 1（id aaaaaaaaaaaa）" },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } },
      { type: "text", text: "背景圖 2（id bbbbbbbbbbbb）" },
      { type: "image", source: { type: "base64", media_type: "image/webp", data: "BBBB" } },
    ]);
    const format = JSON.stringify(jsonOutputFormat(pickAnswerSchema(stills.map((s) => s.id))));
    expect(format).toContain('"enum":["aaaaaaaaaaaa","bbbbbbbbbbbb"]');
    expect(format).toContain('"required":["best","verdicts","summary"]');
  });
});

describe("reading the answer (parsePickAnswer)", () => {
  const ids = ["aaaaaaaaaaaa", "bbbbbbbbbbbb", "cccccccccccc"];

  it("a valid answer: one verdict per still, in the order sent", () => {
    const raw = verdictFor(ids);
    const shuffled = { ...raw, verdicts: [raw.verdicts[2], raw.verdicts[0], raw.verdicts[1]] };
    expect(parsePickAnswer(shuffled, ids)).toEqual(raw);
  });

  it("the recommended still is always worth keeping; long sentences are cut, never refused", () => {
    const raw = verdictFor(ids);
    const long = "字".repeat(60);
    const parsed = parsePickAnswer({ ...raw, verdicts: raw.verdicts.map((v) => (v.id === raw.best ? { ...v, keep: false, note: `  ${long}\n` } : v)), summary: "總".repeat(120) }, ids);
    const best = parsed.verdicts.find((v) => v.id === raw.best)!;
    expect(best.keep).toBe(true);
    expect(Array.from(best.note)).toHaveLength(PICK_NOTE_MAX);
    expect(best.note.endsWith("…")).toBe(true);
    expect(Array.from(parsed.summary)).toHaveLength(PICK_SUMMARY_MAX);
  });

  it("an unknown id is refused, as `best` or as a verdict", () => {
    const raw = verdictFor(ids);
    expect(() => parsePickAnswer({ ...raw, best: "dddddddddddd" }, ids)).toThrow("不在這次送出的圖片");
    expect(() => parsePickAnswer({ ...raw, verdicts: [...raw.verdicts.slice(0, 2), { ...raw.verdicts[2], id: "AI 背景圖 3" }] }, ids)).toThrow("不在這次送出的圖片");
  });

  it("a missing, doubled or empty verdict is refused", () => {
    const raw = verdictFor(ids);
    expect(() => parsePickAnswer({ ...raw, verdicts: raw.verdicts.slice(0, 2) }, ids)).toThrow("沒有每一張圖都各給一個意見");
    expect(() => parsePickAnswer({ ...raw, verdicts: [raw.verdicts[0], raw.verdicts[1], raw.verdicts[1]] }, ids)).toThrow("沒有每一張圖都各給一個意見");
    expect(() => parsePickAnswer({ ...raw, verdicts: [...raw.verdicts, raw.verdicts[0]] }, ids)).toThrow("沒有每一張圖都各給一個意見");
    expect(() => parsePickAnswer({ ...raw, verdicts: raw.verdicts.map((v, i) => (i === 0 ? { ...v, note: "  " } : v)) }, ids)).toThrow("少了理由");
    expect(() => parsePickAnswer({ ...raw, summary: "" }, ids)).toThrow("少了理由");
  });

  it("a refusal in prose, or anything that is not the agreed form, is refused", () => {
    for (const raw of ["抱歉，我無法評論這些圖片。", null, [], { best: ids[0] }, { ...verdictFor(ids), verdicts: "all good" }, { ...verdictFor(ids), verdicts: [{ id: ids[0], keep: "yes", note: "好" }] }]) {
      expect(() => parsePickAnswer(raw, ids)).toThrow("不是約定的格式");
    }
  });
});

describe("the song's pick state", () => {
  const blank = () => ({ assets: [] as Asset[] }) as unknown as Project;
  const result: AiBackgroundPick = {
    at: NOW.toISOString(),
    best: "bbbbbbbbbbbb",
    verdicts: [
      { id: "aaaaaaaaaaaa", keep: false, note: "太亮。" },
      { id: "bbbbbbbbbbbb", keep: true, note: "安靜。" },
    ],
    summary: "第二張最安靜。",
    stills: [
      { id: "aaaaaaaaaaaa", file: "aaaaaaaaaaaa.png" },
      { id: "bbbbbbbbbbbb", file: "bbbbbbbbbbbb.png" },
      { id: "cccccccccccc", file: "cccccccccccc.png" },
    ],
    skipped: ["cccccccccccc"],
  };

  it("restores a stored answer and a lease; old documents and nonsense restore nothing", () => {
    const project = blank();
    restorePickState(project, { lease: { id: "lease", until: 123 }, result });
    expect(pickLease(project)).toEqual({ id: "lease", until: 123 });
    expect(pickResult(project)).toEqual(result);
    for (const raw of [undefined, null, "x", {}, { lease: { id: 5, until: "soon" } }, { result: { ...result, best: "zzzzzzzzzzzz" } }, { result: { ...result, verdicts: [result.verdicts[0]] } }, { result: { ...result, at: "yesterday" } }, { result: { ...result, stills: [result.stills[0]] } }, { result: { ...result, verdicts: [result.verdicts[0], result.verdicts[0]] } }]) {
      const empty = blank();
      restorePickState(empty, raw);
      expect(pickLease(empty)).toBeNull();
      expect(pickResult(empty)).toBeNull();
      expect("aiBackgroundPick" in empty).toBe(false);
    }
  });

  it("a lease runs until its time and is released without losing the answer", () => {
    const project = blank();
    setPickResult(project, result);
    setPickLease(project, { id: "a", until: 1000 });
    expect(pickRunning(project, 999)).toBe(true);
    expect(pickRunning(project, 1000)).toBe(false);
    setPickLease(project, null);
    expect(pickLease(project)).toBeNull();
    expect(pickResult(project)).toEqual(result);
    setPickResult(project, null);
    expect("aiBackgroundPick" in project).toBe(false);
  });

  it("an answer is current only for exactly the stills it was made for", () => {
    const still = (id: string, over: Partial<Asset> = {}) => ({ id, file: `${id}.png`, origin: "ai-background", mimeType: "image/png", ...over }) as Asset;
    const kept = [still("aaaaaaaaaaaa"), still("bbbbbbbbbbbb"), still("cccccccccccc")];
    const upload = { id: "eeeeeeeeeeee", file: "eeeeeeeeeeee.png", mimeType: "image/png" } as Asset;
    const clip = still("ffffffffffff", { motionOf: "aaaaaaaaaaaa", mimeType: "video/mp4" });
    expect(pickIsCurrent(result, kept)).toBe(true);
    // other assets, a motion clip, the order and the stage switch do not matter
    expect(pickIsCurrent(result, [upload, kept[2], clip, { ...kept[0], stageOff: true }, kept[1]])).toBe(true);
    // a deleted still, a new one, a replaced file: stale
    expect(pickIsCurrent(result, kept.slice(0, 2))).toBe(false);
    expect(pickIsCurrent(result, [...kept.slice(0, 2), still("dddddddddddd")])).toBe(false);
    expect(pickIsCurrent(result, [kept[0], kept[1], still("cccccccccccc", { file: "cccccccccccc.webp" })])).toBe(false);
    expect(pickIsCurrent(result, [])).toBe(false);
    expect(pickIsCurrent(null, kept)).toBe(false);
  });
});

describe("who may ask", () => {
  it("the gate of 看成品: Claude connected, and the deployment's switch", () => {
    vi.stubEnv("LIVELYRICS_VISUAL_REVIEW", "");
    expect(pickServerRefusal(true)).toBeNull();
    expect(pickServerRefusal(false)).toContain("沒有連接 Claude");
    vi.stubEnv("LIVELYRICS_VISUAL_REVIEW", "off");
    expect(pickServerRefusal(true)).toContain("LIVELYRICS_VISUAL_REVIEW");
  });

  it("a designed, idle song with at least two stills that can be sent", async () => {
    const project = await makeSong(2);
    expect(pickRefusal(project, false)).toBeNull();
    expect(pickStatus(project, { configured: true })).toEqual({ enabled: true, running: false });
    expect(pickStatus(project, { configured: false })).toMatchObject({ enabled: false, running: false, blocked: expect.stringContaining("沒有連接 Claude") });
    expect(pickRefusal(project, true)).toContain("正在處理中");
    expect(pickRefusal({ ...project, plan: null }, false)).toContain("主視覺設計完成後");
    expect(pickRefusal({ ...project, assets: stillsOf(project).slice(0, 1) }, false)).toContain("至少要保留 2 張");
    expect(pickRefusal({ ...project, assets: [] }, false)).toContain("至少要保留 2 張");
    // a still being generated is about to change the set
    const generating = structuredClone(project);
    writeBackgroundState(generating, { ...readBackgroundState(generating), lease: { id: "gen", until: Date.now() + 60_000 } });
    expect(pickRefusal(generating, false)).toContain("正在生成一張背景圖");
    // another pick holds the lease
    const picking = structuredClone(project);
    setPickLease(picking, { id: "other", until: Date.now() + 60_000 });
    expect(pickRefusal(picking, false)).toBe(PICK_BUSY_MESSAGE);
    expect(pickStatus(picking, { configured: true })).toEqual({ enabled: true, running: true, blocked: PICK_BUSY_MESSAGE });
  });

  it("a still over 3.5 MB or of another type cannot be sent; fewer than two left is refused by name", async () => {
    expect(pickSendable({ mimeType: "image/png", bytes: MAX_PICK_IMAGE_BYTES })).toBe(true);
    expect(pickSendable({ mimeType: "image/png", bytes: MAX_PICK_IMAGE_BYTES + 1 })).toBe(false);
    expect(pickSendable({ mimeType: "image/jpeg", bytes: 10 })).toBe(true);
    expect(pickSendable({ mimeType: "image/webp", bytes: 10 })).toBe(true);
    expect(pickSendable({ mimeType: "image/gif", bytes: 10 })).toBe(false);
    expect(pickSendable({ mimeType: "image/png", bytes: 0 })).toBe(false);
    const project = await makeSong(2);
    const big = { ...project, assets: project.assets.map((a, i) => (i === 0 ? { ...a, bytes: MAX_PICK_IMAGE_BYTES + 1 } : a)) };
    const refusal = pickRefusal(big, false)!;
    expect(refusal).toContain(`「${stillsOf(project)[0].name}」`);
    expect(refusal).toContain("3.5 MB");
    expect(refusal).toContain("沒有使用 Claude API");
  });
});

describe("the job (runBackgroundPick)", () => {
  it("sends exactly the kept stills' stored bytes with the design summary, and stores the answer", async () => {
    const project = await makeSong(3);
    const stills = stillsOf(project);
    const ids = stills.map((a) => a.id);
    const callsBefore = readBackgroundState(project).calls;
    const t = fakeTransport([answer(verdictFor(ids))]);
    const saved = await runBackgroundPick(project.id, deps(t));

    expect(t.calls).toHaveLength(1);
    const content = sentContent(t);
    const images = content.filter((b) => b.type === "image");
    expect(images).toHaveLength(3);
    for (const [i, a] of stills.entries()) {
      const onDisk = await fs.readFile(assetPath(project.id, a));
      expect(images[i].source).toEqual({ type: "base64", media_type: "image/png", data: onDisk.toString("base64") });
      expect(content[i * 2]).toEqual({ type: "text", text: `背景圖 ${i + 1}（id ${a.id}）` });
    }
    expect(new Set(images.map((b) => b.source!.data)).size).toBe(3);
    expect(content).toHaveLength(7);
    // the words that go with them: the design summary, never the song's own
    const words = content.filter((b) => b.type === "text").map((b) => b.text).join("\n") + JSON.stringify(t.calls[0].system);
    expect(words).toContain("# 這些圖怎麼上台");
    for (const word of [TITLE, ARTIST, ALBUM, LYRIC, ...stills.map((a) => a.name)]) expect(words).not.toContain(word);
    for (const line of input.lyrics.lines) if (Array.from(line.text.trim()).length >= 4) expect(words).not.toContain(line.text.trim());
    expect(t.calls[0].model).toBe("m1");
    expect(JSON.stringify(t.calls[0].output_config)).toContain(`"enum":${JSON.stringify(ids)}`);
    expect(t.calls[0].tools).toBeUndefined();

    // stored with the stills it was made for; advisory: no switch moved, no image call counted
    const expected: AiBackgroundPick = { at: NOW.toISOString(), ...verdictFor(ids), stills: stills.map((a) => ({ id: a.id, file: a.file })) };
    expect(pickResult(saved)).toEqual(expected);
    const after = await stored(project.id);
    expect(pickResult(after)).toEqual(expected);
    expect(pickIsCurrent(pickResult(after), after.assets)).toBe(true);
    expect(pickRunning(after)).toBe(false);
    expect(pickLease(after)).toBeNull();
    expect(after.assets).toEqual(project.assets);
    expect(readBackgroundState(after).calls).toBe(callsBefore);
    expect(pickStatus(after, { configured: true })).toEqual({ enabled: true, running: false, result: expected });
  });

  it("deleting a still afterwards makes the stored answer stale", async () => {
    const project = await makeSong(3);
    const ids = stillsOf(project).map((a) => a.id);
    await runBackgroundPick(project.id, deps(fakeTransport([answer(verdictFor(ids))])));
    await removeAsset(project.id, ids[2]);
    const after = await stored(project.id);
    expect(pickResult(after)!.best).toBe(ids[1]);
    expect(pickIsCurrent(pickResult(after), after.assets)).toBe(false);
  });

  it("a still that cannot be sent is left out and named; the others are judged", async () => {
    const made = await makeSong(3);
    const [a, b, c] = stillsOf(made);
    await updateProject(made.id, (p) => {
      p.assets = p.assets.map((x) => (x.id === b.id ? { ...x, bytes: MAX_PICK_IMAGE_BYTES + 1 } : x));
    });
    const t = fakeTransport([answer(verdictFor([a.id, c.id]))]);
    const saved = await runBackgroundPick(made.id, deps(t));
    expect(sentContent(t).filter((x) => x.type === "image")).toHaveLength(2);
    expect(JSON.stringify(t.calls[0].messages)).not.toContain(b.id);
    const result = pickResult(saved)!;
    expect(result.skipped).toEqual([b.id]);
    expect(result.verdicts.map((v) => v.id)).toEqual([a.id, c.id]);
    expect(result.stills.map((s) => s.id)).toEqual([a.id, b.id, c.id]);
    expect(pickIsCurrent(result, saved.assets)).toBe(true);
  });

  it("fewer than two stills that can be sent: refused before Claude is called", async () => {
    const two = await makeSong(2);
    const [a, b] = stillsOf(two);
    const t = fakeTransport([answer(verdictFor([a.id, b.id]))]);
    // one file is gone from the disk (its record says it is fine)
    await fs.rm(assetPath(two.id, a));
    await expect(runBackgroundPick(two.id, deps(t))).rejects.toMatchObject({ status: 409, message: expect.stringContaining(`「${a.name}」`) });
    // one record says the file is too large
    await updateProject(two.id, (p) => {
      p.assets = p.assets.map((x) => (x.id === b.id ? { ...x, bytes: MAX_PICK_IMAGE_BYTES + 1 } : x));
    });
    await expect(runBackgroundPick(two.id, deps(t))).rejects.toMatchObject({ status: 409, message: expect.stringContaining("沒有使用 Claude API") });
    expect(t.calls).toHaveLength(0);
    const after = await stored(two.id);
    expect(pickRunning(after)).toBe(false);
    expect(pickResult(after)).toBeNull();
    // and with one still, or none
    const one = await updateProject(two.id, (p) => {
      p.assets = p.assets.filter((x) => x.id !== a.id);
    });
    expect(stillsOf(one)).toHaveLength(1);
    await expect(runBackgroundPick(two.id, deps(t))).rejects.toMatchObject({ status: 409, message: expect.stringContaining("至少要保留 2 張") });
    expect(t.calls).toHaveLength(0);
  });

  it("an answer about other pictures, a refusal, prose or an API error is a failure in plain words: nothing is stored", async () => {
    const project = await makeSong(3);
    const ids = stillsOf(project).map((a) => a.id);
    const good = verdictFor(ids);
    const cases: Array<[Parameters<typeof fakeTransport>[0][number], string]> = [
      [answer({ ...good, best: "dddddddddddd" }), "不在這次送出的圖片"],
      [answer({ ...good, verdicts: good.verdicts.slice(1) }), "沒有每一張圖都各給一個意見"],
      [message([], "refusal", { stop_details: refusalDetails(null) }), "婉拒"],
      [answer("抱歉，我沒辦法評論這些圖片。"), "不是有效的 JSON"],
      [new Error("socket hang up"), "socket hang up"],
    ];
    for (const [scripted, words] of cases) {
      const t = fakeTransport([scripted]);
      const failure = await runBackgroundPick(project.id, deps(t)).catch((err: unknown) => err as { status: number; message: string });
      expect(failure).toMatchObject({ status: 502 });
      expect((failure as { message: string }).message).toMatch(/^設計師沒有挑成：/);
      expect((failure as { message: string }).message).toContain(words);
      expect((failure as { message: string }).message).toContain("沒有存下任何建議");
      expect(t.calls).toHaveLength(1);
      const after = await stored(project.id);
      expect(pickResult(after)).toBeNull();
      expect(pickRunning(after)).toBe(false);
    }
    // an earlier answer survives a later failure
    const kept = await runBackgroundPick(project.id, deps(fakeTransport([answer(good)])));
    await expect(runBackgroundPick(project.id, deps(fakeTransport([message([], "refusal")])))).rejects.toMatchObject({ status: 502 });
    expect(pickResult(await stored(project.id))).toEqual(pickResult(kept));
  });

  it("without Claude, or with the deployment's switch off, nothing is asked", async () => {
    const project = await makeSong(2);
    const t = fakeTransport([]);
    await expect(runBackgroundPick(project.id, { ...deps(t), configured: false })).rejects.toMatchObject({ status: 409, message: expect.stringContaining("沒有連接 Claude") });
    vi.stubEnv("LIVELYRICS_VISUAL_REVIEW", "off");
    await expect(runBackgroundPick(project.id, deps(t))).rejects.toMatchObject({ status: 409, message: expect.stringContaining("LIVELYRICS_VISUAL_REVIEW") });
    expect(t.calls).toHaveLength(0);
    expect(pickLease(await stored(project.id))).toBeNull();
  });
});

describe("one pick at a time", () => {
  it("a second request while one runs is refused without a call; the lease ends with the request", async () => {
    const project = await makeSong(2);
    const ids = stillsOf(project).map((a) => a.id);
    const gate = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const inner = fakeTransport([answer(verdictFor(ids))]);
    const slow = {
      calls: inner.calls,
      stream: async (...args: Parameters<typeof inner.stream>) => {
        started.resolve();
        await gate.promise;
        return inner.stream(...args);
      },
    };
    const first = runBackgroundPick(project.id, deps(slow as never));
    await started.promise;
    try {
      const during = await stored(project.id);
      expect(pickRunning(during)).toBe(true);
      expect(pickStatus(during, { configured: true })).toMatchObject({ running: true, blocked: PICK_BUSY_MESSAGE });
      await expect(runBackgroundPick(project.id, deps(inner))).rejects.toMatchObject({ status: 409, message: PICK_BUSY_MESSAGE });
    } finally {
      gate.resolve();
    }
    const saved = await first;
    expect(inner.calls).toHaveLength(1);
    expect(pickRunning(saved)).toBe(false);
    expect(pickResult(saved)!.best).toBe(ids[1]);
  });

  it("a lease left by a killed request expires on its own", async () => {
    const project = await makeSong(2);
    const ids = stillsOf(project).map((a) => a.id);
    const stuck = await updateProject(project.id, (p) => {
      setPickLease(p, { id: "dead", until: Date.now() - 1 });
    });
    expect(pickRunning(stuck)).toBe(false);
    const saved = await runBackgroundPick(project.id, deps(fakeTransport([answer(verdictFor(ids))])));
    expect(pickResult(saved)!.best).toBe(ids[1]);
    expect(pickLease(saved)).toBeNull();
  });

  it("a still deleted while Claude was looking: the answer is about another set and is not stored", async () => {
    const project = await makeSong(3);
    const ids = stillsOf(project).map((a) => a.id);
    const inner = fakeTransport([answer(verdictFor(ids))]);
    const racing = {
      calls: inner.calls,
      stream: async (...args: Parameters<typeof inner.stream>) => {
        await removeAsset(project.id, ids[0]);
        return inner.stream(...args);
      },
    };
    await expect(runBackgroundPick(project.id, deps(racing as never))).rejects.toMatchObject({ status: 409, message: expect.stringContaining("沒有存下來") });
    const after = await stored(project.id);
    expect(pickResult(after)).toBeNull();
    expect(pickRunning(after)).toBe(false);
  });
});

describe("the routes", () => {
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
  const post = async (id: string, headers: Record<string, string> = {}) => {
    const res = await POST(new Request(`http://localhost/api/projects/${id}/ai-backgrounds/pick`, { method: "POST", headers }), ctx(id));
    return { status: res.status, body: (await res.json()) as AiBackgroundResponse & { error?: string } };
  };

  it("stays inside the platform's limit", () => {
    expect(maxDuration).toBeLessThanOrEqual(300);
  });

  it("the ai-backgrounds status carries the pick state, also without an image key", async () => {
    const project = await makeSong(2);
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-test-0000000000000000");
    const ids = stillsOf(project).map((a) => a.id);
    const saved = await runBackgroundPick(project.id, deps(fakeTransport([answer(verdictFor(ids))])));
    const res = await GET(new Request(`http://localhost/api/projects/${project.id}/ai-backgrounds`), ctx(project.id));
    const body = (await res.json()) as AiBackgroundResponse;
    expect(body).toMatchObject({ enabled: false, kept: 2, pick: { enabled: true, running: false, result: pickResult(saved) } });
    expect(body.pick!.blocked).toBeUndefined();
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "");
    const off = (await (await GET(new Request(`http://localhost/api/projects/${project.id}/ai-backgrounds`), ctx(project.id))).json()) as AiBackgroundResponse;
    expect(off.pick).toMatchObject({ enabled: false, running: false, blocked: expect.stringContaining("沒有連接 Claude"), result: pickResult(saved) });
  });

  it("POST is refused from another site, without Claude, with too few stills and while a pick runs", async () => {
    const project = await makeSong(1);
    expect((await post(project.id, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await post(project.id, { origin: "https://evil.example" })).status).toBe(403);
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "");
    const off = await post(project.id);
    expect(off.status).toBe(409);
    expect(off.body.error).toContain("沒有連接 Claude");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-test-0000000000000000");
    const few = await post(project.id);
    expect(few.status).toBe(409);
    expect(few.body.error).toContain("至少要保留 2 張");
    // a second still, and a live lease: refused before any request leaves
    await generateOneBackground(project.id, 1, { name: "gemini", generate: async () => ({ bytes: png(200), fileName: "stage.png", width: 64, height: 36, model: "stub-model" }) });
    await updateProject(project.id, (p) => {
      setPickLease(p, { id: "other", until: Date.now() + 60_000 });
    });
    const busy = await post(project.id);
    expect(busy.status).toBe(409);
    expect(busy.body.error).toBe(PICK_BUSY_MESSAGE);
    expect((await post("aaaaaaaaaaaa")).status).toBe(404);
    for (const line of logs) expect(line).not.toContain("sk-ant-test");
  });
});
