// 字卡質感 (round 39): the request's validation, the one-material-per-press job (the AI 背景圖 lease
// and call counter), the stored asset's server-set marker, and the prompt.

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getStatus } from "@/app/api/projects/[id]/ai-backgrounds/route";
import { PATCH as patchAsset } from "@/app/api/projects/[id]/assets/[assetId]/route";
import { POST } from "@/app/api/projects/[id]/title-card/route";
import { isAiStill, isTitleMaterial, MAX_AI_BACKGROUND_CALLS, type AiBackgroundResponse } from "@/lib/ai-background";
import { TITLE_MATERIALS, titleMaterialById, titleMaterialOf } from "@/lib/title-material";
import { normalizeTypeSystem } from "@/lib/type/normalize";
import type { Project } from "@/lib/types";
import { generateOneBackground } from "./ai-background-job";
import { AiBackgroundError, type BackgroundProvider, type GeneratedImage } from "./ai-background-provider";
import { readBackgroundState, writeBackgroundState } from "./ai-background-state";
import { titleMaterialColours, titleMaterialPrompt } from "./designer/title-material-prompt";
import { offlineDesign } from "./designer/offline";
import { AUDIT_SONGS, auditInput, auditSong } from "./designer/testing/audit-songs";
import { assetPath, createProject, getProject, removeAsset, updateProject } from "./storage";
import { encodePng } from "./thumb";
import { generateTitleMaterial, glyphSizeFor, materialRefusal, materialStatus, pngSize, readMaterialRequest } from "./title-material-job";

const KEY = "AIzaROUTE-TEST-KEY-0123456789";
const png = (w: number, h: number, v = 70) => encodePng(w, h, new Uint8Array(w * h * 3).fill(v));
const GLYPHS = png(1376, 768, 255);
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const answer = (bytes: Uint8Array = png(1376, 768)): GeneratedImage => ({ bytes, fileName: "material.png", width: 1376, height: 768, model: "stub-model" });
const input = auditInput(auditSong("citypop"));
const LAYOUT = "layout0001";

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
  vi.unstubAllGlobals();
  if (root) await fs.rm(root, { recursive: true, force: true });
  root = undefined;
  for (const line of logs) expect(line).not.toContain(KEY);
});

/** A designed song with a type system and its title card on (or off). */
async function makeSong(card = true): Promise<Project> {
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("LIVELYRICS_PASSWORD", "");
  root = await fs.mkdtemp(path.join(tmpdir(), "livelyrics-material-"));
  vi.stubEnv("LIVELYRICS_DATA_DIR", root);
  vi.stubEnv("LIVELYRICS_STORAGE", "local");
  const tempPath = path.join(root, "audio.part");
  await fs.writeFile(tempPath, "mock audio");
  const project = await createProject({ meta: input.meta, analysis: input.analysis, audio: { tempPath, ext: "wav" } });
  const base = offlineDesign(input);
  const { system } = normalizeTypeSystem(base.typeSystem ?? { voice: "mv-card" }, { lines: input.lyrics?.lines ?? [], sections: base.sections, duration: input.meta.duration, voice: "mv-card" });
  return updateProject(project.id, (p) => {
    p.plan = { ...base, typeSystem: system };
    p.lyrics = input.lyrics ?? p.lyrics;
    p.status = "ready";
    if (card) p.output = { ...p.output, titleCard: true };
  });
}

interface Seen {
  prompt: string;
  references: number;
  type?: string;
  plate?: boolean;
  shape: string;
}
function provider(make: () => Promise<GeneratedImage> = async () => answer(), seen: Seen[] = [], references = true): BackgroundProvider {
  return {
    name: "gemini",
    references,
    async generate(req) {
      seen.push({ prompt: req.prompt, references: req.references?.length ?? 0, type: req.references?.[0]?.mediaType, plate: req.plate, shape: req.shape });
      return make();
    },
  };
}
const request = (over: Record<string, unknown> = {}) => readMaterialRequest({ glyphs: b64(GLYPHS), layout: LAYOUT, material: "foil", expectCalls: 0, ...over });
const post = (id: string, body: unknown, headers: Record<string, string> = {}) =>
  POST(new Request(`http://localhost/api/projects/${id}/title-card`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

describe("title material: the request", () => {
  it("reads a PNG's size from its header and nothing else's", () => {
    expect(pngSize(GLYPHS)).toEqual({ width: 1376, height: 768 });
    expect(pngSize(png(768, 1376))).toEqual({ width: 768, height: 1376 });
    expect(pngSize(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(40).fill(0)]))).toBeNull();
    expect(pngSize(new Uint8Array(8))).toBeNull();
  });

  it("takes a base64 PNG, a layout key, a known material and the current count", () => {
    const r = request({ material: "chrome", expectCalls: 3 });
    expect(r.material.id).toBe("chrome");
    expect(r.layout).toBe(LAYOUT);
    expect(r.expectCalls).toBe(3);
    expect(pngSize(r.bytes)).toEqual({ width: 1376, height: 768 });
  });

  it("refuses anything else with a plain reason, before any state is read", () => {
    expect(() => request({ expectCalls: undefined })).toThrow(/生成次數/);
    expect(() => request({ expectCalls: -1 })).toThrow(/生成次數/);
    expect(() => request({ layout: "../etc" })).toThrow(/版面/);
    expect(() => request({ layout: undefined })).toThrow(/版面/);
    expect(() => request({ material: "velvet" })).toThrow(/質感/);
    expect(() => request({ glyphs: "" })).toThrow(/字形圖片/);
    expect(() => request({ glyphs: "data:image/png;base64,AAAA" })).toThrow(/字形圖片/);
    expect(() => request({ glyphs: b64(new Uint8Array(64).fill(7)) })).toThrow(/PNG/);
    expect(() => request({ glyphs: "A".repeat(2_100_000) })).toThrow(/太大/);
    expect(() => readMaterialRequest(null)).toThrow();
    expect(() => readMaterialRequest([1, 2])).toThrow();
  });
});

describe("title material: when a press may buy one", () => {
  it("needs a design with a type system, the card on, a title, and calls left", async () => {
    const project = await makeSong(false);
    const state = readBackgroundState(project);
    expect(materialRefusal(project, state, false)).toMatch(/歌名字卡/);
    const on = { ...project, output: { ...project.output, titleCard: true } };
    expect(materialRefusal(on, state, false)).toBeNull();
    expect(materialRefusal(on, state, true)).toMatch(/處理中/);
    expect(materialRefusal({ ...on, plan: null }, state, false)).toMatch(/設計完成/);
    expect(materialRefusal({ ...on, plan: { ...on.plan!, typeSystem: undefined } }, state, false)).toMatch(/舊版/);
    expect(materialRefusal({ ...on, meta: { ...on.meta, title: "" } }, state, false)).toMatch(/歌名/);
    expect(materialRefusal(on, { calls: MAX_AI_BACKGROUND_CALLS }, false)).toMatch(/上限/);
    expect(materialRefusal(on, { calls: 0, lease: { id: "x", until: Date.now() + 60_000 } }, false)).toMatch(/正在生成/);
  });

  it("is offered only with a provider that can restyle a picture", async () => {
    const project = await makeSong();
    expect(materialStatus(project, { enabled: true, provider: "gemini" }, false)).toEqual({ supported: true });
    expect(materialStatus(project, { enabled: true, provider: "openai" }, false)).toEqual({ supported: false });
    expect(materialStatus(project, { enabled: false, disabledReason: "no-key" }, false)).toEqual({ supported: false });
    expect(materialStatus(project, { enabled: true, provider: "gemini", keyProblem: "金鑰格式不對" }, false)).toEqual({ supported: true, blocked: "金鑰格式不對" });
  });

  it("the status route carries it next to the stills' state", async () => {
    const project = await makeSong();
    vi.stubEnv("GEMINI_API_KEY", KEY);
    const res = await getStatus(new Request(`http://localhost/api/projects/${project.id}/ai-backgrounds`), { params: Promise.resolve({ id: project.id }) });
    const body = (await res.json()) as AiBackgroundResponse;
    expect(body.material).toEqual({ supported: true });
    expect(body.calls).toBe(0);
  });
});

describe("title material: one press, one material", () => {
  it("sends the glyph picture and a prompt without the song, stores the answer with a server-set marker and counts one call", async () => {
    const project = await makeSong();
    const seen: Seen[] = [];
    const { project: saved, created } = await generateTitleMaterial(project.id, request({ material: "chrome" }), provider(undefined, seen));
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ references: 1, type: "image/png", plate: true, shape: "landscape" });
    expect(seen[0].prompt).toContain(titleMaterialById("chrome")!.words);
    expect(seen[0].prompt).not.toContain(project.meta.title);
    expect(seen[0].prompt).not.toContain(project.meta.artist);
    const material = titleMaterialOf(saved.assets)!;
    expect(material.id).toBe(created);
    expect(material).toMatchObject({ origin: "ai-background", titleCard: LAYOUT, kind: "image", name: "歌名字卡質感（鏡面鉻）" });
    expect(material.tags).toEqual(["AI 生成", "字卡質感"]);
    // not a still: it takes none of the three places and is never a stage background
    expect(isAiStill(material)).toBe(false);
    expect(saved.assets.filter(isAiStill)).toHaveLength(0);
    expect(readBackgroundState(saved)).toEqual({ calls: 1 });
    await expect(fs.stat(assetPath(saved.id, material))).resolves.toBeTruthy();
  });

  it("a second press replaces the material and removes the old file", async () => {
    const project = await makeSong();
    const first = await generateTitleMaterial(project.id, request(), provider());
    const old = titleMaterialOf(first.project.assets)!;
    const second = await generateTitleMaterial(project.id, request({ expectCalls: 1, layout: "layout0002", material: "neon" }), provider());
    const mats = second.project.assets.filter(isTitleMaterial);
    expect(mats).toHaveLength(1);
    expect(mats[0]).toMatchObject({ titleCard: "layout0002", name: "歌名字卡質感（霓虹燈管）" });
    expect(mats[0].id).not.toBe(old.id);
    expect(readBackgroundState(second.project).calls).toBe(2);
    await expect(fs.stat(assetPath(project.id, old))).rejects.toThrow();
  });

  it("shares the song's call counter and lease with the stills, and leaves them alone", async () => {
    const project = await makeSong();
    const stillProvider: BackgroundProvider = { name: "gemini", references: true, generate: async () => ({ ...answer(), fileName: "stage.png" }) };
    await generateOneBackground(project.id, 0, stillProvider);
    await expect(generateTitleMaterial(project.id, request({ expectCalls: 0 }), provider())).rejects.toMatchObject({ status: 409 });
    const { project: saved } = await generateTitleMaterial(project.id, request({ expectCalls: 1 }), provider());
    expect(saved.assets.filter(isAiStill)).toHaveLength(1);
    expect(saved.assets.filter(isTitleMaterial)).toHaveLength(1);
    expect(readBackgroundState(saved).calls).toBe(2);
    // a running request (either kind) blocks the other
    await updateProject(project.id, (p) => writeBackgroundState(p, { calls: 2, lease: { id: "other", until: Date.now() + 60_000 } }));
    await expect(generateTitleMaterial(project.id, request({ expectCalls: 2 }), provider())).rejects.toMatchObject({ status: 409, message: expect.stringContaining("正在生成") });
    await expect(generateOneBackground(project.id, 2, stillProvider)).rejects.toMatchObject({ status: 409 });
  });

  it("buys nothing for a stale count, a picture of another shape, or a card that is off", async () => {
    const project = await makeSong();
    const seen: Seen[] = [];
    await expect(generateTitleMaterial(project.id, request({ expectCalls: 4 }), provider(undefined, seen))).rejects.toMatchObject({ status: 409 });
    await expect(generateTitleMaterial(project.id, request({ glyphs: b64(png(768, 1376, 255)) }), provider(undefined, seen))).rejects.toMatchObject({ status: 409, message: expect.stringContaining("比例") });
    await updateProject(project.id, (p) => {
      p.output = { ...p.output, titleCard: undefined };
    });
    await expect(generateTitleMaterial(project.id, request(), provider(undefined, seen))).rejects.toMatchObject({ status: 409, message: expect.stringContaining("歌名字卡") });
    expect(seen).toHaveLength(0);
    expect(readBackgroundState((await getProject(project.id))!)).toEqual({ calls: 0 });
  });

  it("asks for the glyph picture in the output's shape", async () => {
    const project = await makeSong();
    expect(glyphSizeFor(project)).toEqual({ shape: "landscape", width: 1376, height: 768 });
    expect(glyphSizeFor({ output: { ...project.output, width: 1080, height: 1920 } })).toEqual({ shape: "portrait", width: 768, height: 1376 });
    expect(glyphSizeFor({ output: { ...project.output, width: 1440, height: 1080 } })).toEqual({ shape: "square", width: 1024, height: 1024 });
  });

  it("gives the call back when nothing was billed, keeps it when something was, and always releases the lease", async () => {
    const project = await makeSong();
    const failing = (billed: boolean) => provider(async () => Promise.reject(new AiBackgroundError(billed ? 502 : 400, "refused", billed, "m")));
    await expect(generateTitleMaterial(project.id, request(), failing(false))).rejects.toMatchObject({ billed: false });
    expect(readBackgroundState((await getProject(project.id))!)).toEqual({ calls: 0 });
    await expect(generateTitleMaterial(project.id, request(), failing(true))).rejects.toMatchObject({ billed: true });
    expect(readBackgroundState((await getProject(project.id))!)).toEqual({ calls: 1 });
    expect(titleMaterialOf((await getProject(project.id))!.assets)).toBeNull();
  });

  it("is refused with a provider that cannot take a picture, before anything is counted", async () => {
    const project = await makeSong();
    const seen: Seen[] = [];
    await expect(generateTitleMaterial(project.id, request(), provider(undefined, seen, false))).rejects.toMatchObject({ status: 409, message: expect.stringContaining("Google Gemini") });
    expect(seen).toHaveLength(0);
    expect(readBackgroundState((await getProject(project.id))!)).toEqual({ calls: 0 });
  });

  it("deleting the material keeps the count; the stills' count is not confused by it", async () => {
    const project = await makeSong();
    const { created } = await generateTitleMaterial(project.id, request(), provider());
    const after = await removeAsset(project.id, created);
    expect(titleMaterialOf(after!.assets)).toBeNull();
    expect(readBackgroundState(after!)).toEqual({ calls: 1 });
  });
});

describe("title material: the route", () => {
  it("is refused without a key, from another site, and for a body that is not JSON", async () => {
    const project = await makeSong();
    const body = { glyphs: b64(GLYPHS), layout: LAYOUT, material: "foil", expectCalls: 0 };
    expect((await post(project.id, body)).status).toBe(403);
    vi.stubEnv("GEMINI_API_KEY", KEY);
    expect((await post(project.id, body, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    const form = await POST(new Request(`http://localhost/api/projects/${project.id}/title-card`, { method: "POST", headers: { "content-type": "text/plain" }, body: "x" }), { params: Promise.resolve({ id: project.id }) });
    expect(form.status).toBe(415);
    expect((await post(project.id, { ...body, material: "velvet" })).status).toBe(400);
    expect(readBackgroundState((await getProject(project.id))!)).toEqual({ calls: 0 });
  });
});

describe("title material: the asset routes keep the marker the server's", () => {
  it("a PATCH can switch it off the stage and rename it, never move it to another layout or turn an upload into one", async () => {
    const project = await makeSong();
    const { created } = await generateTitleMaterial(project.id, request(), provider());
    const patch = (body: unknown) =>
      patchAsset(new Request(`http://localhost/api/projects/${project.id}/assets/${created}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: project.id, assetId: created }) });
    expect((await patch({ stageOff: true, titleCard: "hacked0001", tags: ["mine"], name: "金色" })).status).toBe(200);
    const stored = titleMaterialOf((await getProject(project.id))!.assets)!;
    expect(stored).toMatchObject({ stageOff: true, titleCard: LAYOUT, name: "金色", origin: "ai-background" });
    expect(stored.tags).toEqual(["AI 生成", "字卡質感", "mine"]);
  });
});

describe("title material: the prompt", () => {
  it("never holds a title, an artist or a lyric, for every audit song and every material", () => {
    for (const song of AUDIT_SONGS) {
      const songInput = auditInput(song);
      const plan = offlineDesign(songInput);
      for (const material of TITLE_MATERIALS) {
        const prompt = titleMaterialPrompt({ plan }, material, "landscape");
        expect(prompt).toContain(material.words);
        expect(prompt).not.toContain(songInput.meta.title);
        if (songInput.meta.artist) expect(prompt).not.toContain(songInput.meta.artist);
        for (const line of songInput.lyrics?.lines ?? []) if (line.text.trim().length >= 4) expect(prompt).not.toContain(line.text.trim());
        expect(prompt).not.toMatch(/#[0-9a-f]{6}/i);
      }
    }
  });

  it("asks for the same lettering, a black surround, and the look's colours in words", () => {
    const plan = offlineDesign(input);
    const prompt = titleMaterialPrompt({ plan }, TITLE_MATERIALS[0], "portrait");
    expect(prompt).toMatch(/tall 9:16/);
    expect(prompt).toMatch(/Keep every character, every stroke and every position exactly/);
    expect(prompt).toMatch(/pure black/);
    expect(prompt).toMatch(/add no other text/);
    const colours = titleMaterialColours({ plan });
    expect(colours.ink).toMatch(/^#[0-9a-f]{6}$/i);
    expect(titleMaterialColours({ plan: null }).ink).toBe("#f5f3ef");
  });
});
