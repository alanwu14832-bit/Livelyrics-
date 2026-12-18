// AI 背景圖: the song's state and quota, the one-still-per-request job, the routes (GET always 200,
// POST { expectCalls }), the asset route (stored stills served without a key, stageOff PATCH), and
// the image prompt.

import { promises as fs, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/projects/[id]/ai-backgrounds/route";
import { GET as getAsset, HEAD as headAsset, PATCH as patchAsset } from "@/app/api/projects/[id]/assets/[assetId]/route";
import { POST as uploadAsset } from "@/app/api/projects/[id]/assets/route";
import { POST as uploadMood } from "@/app/api/projects/[id]/moodboard/route";
import {
  AI_BACKGROUND_TAG,
  AI_REFERENCE_TAG,
  isStageBackground,
  MAX_AI_BACKGROUND_CALLS,
  MAX_AI_BACKGROUNDS,
  MAX_AI_REFERENCE_BYTES,
  MAX_AI_REFERENCES,
  referenceCandidates,
  type AiBackgroundResponse,
} from "@/lib/ai-background";
import { api } from "@/lib/api-client";
import { stageAssetFileUrl, stageAssets } from "@/lib/asset-scope";
import { parseLyricsText } from "@/lib/lyrics/lrc";
import type { Asset, DesignPlan, Project } from "@/lib/types";
import { generateOneBackground, LEASE_MS, loadReferences, requestedReferences, STALE_MESSAGE } from "./ai-background-job";
import { storeCollected, type IncomingVisual } from "./collected-storage";
import { AiBackgroundError, backgroundProvider, type BackgroundProvider, type GeneratedImage } from "./ai-background-provider";
import { readBackgroundState, restoreBackgroundState, writeBackgroundState } from "./ai-background-state";
import { backgroundPrompt, referenceBrief } from "./designer/background-prompt";
import { offlineDesign } from "./designer/offline";
import { AUDIT_SONGS, auditInput, auditPublicInfo, auditSong, EMO_LRC } from "./designer/testing/audit-songs";
import { demoMeta } from "./designer/testing/fixtures";
import { assetPath, createProject, deleteProject, getProject, projectDir, removeAsset, updateProject } from "./storage";
import { setStoresForTesting } from "./store";
import { createBlobFileStore } from "./store/blob-files";
import { createSqlDocumentStore } from "./store/sql-docs";
import { createFakeBlob } from "./store/testing/fake-blob";
import { createTestDatabase } from "./store/testing/pglite";
import { encodePng } from "./thumb";

const KEY = "AIzaROUTE-TEST-KEY-0123456789";
const png = (w: number, h: number) => encodePng(w, h, new Uint8Array(w * h * 3).fill(70));
const LANDSCAPE = png(1376, 768);
const PORTRAIT = png(768, 1376);
const still = (bytes: Uint8Array = LANDSCAPE, width = 1376, height = 768): GeneratedImage => ({ bytes, fileName: "stage.png", width, height, model: "stub-model" });
const geminiImage = (bytes: Uint8Array = LANDSCAPE) => Response.json({ candidates: [{ content: { parts: [{ inlineData: { data: Buffer.from(bytes).toString("base64") } }] } }] });
const geminiError = (status: number, code: string, message: string) => Response.json({ error: { code: status, status: code, message } }, { status });
const input = auditInput(auditSong("citypop"));
const plan = offlineDesign(input);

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
  setStoresForTesting(null);
  if (root) await fs.rm(root, { recursive: true, force: true });
  root = undefined;
  for (const line of logs) expect(line).not.toContain(KEY);
});

async function makeSong(cloudAudio?: { url: string; pathname: string }): Promise<Project> {
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("LIVELYRICS_PASSWORD", "");
  let audio: Parameters<typeof createProject>[0]["audio"];
  if (cloudAudio) audio = { blob: cloudAudio, ext: "wav" };
  else {
    root = await fs.mkdtemp(path.join(tmpdir(), "livelyrics-background-"));
    vi.stubEnv("LIVELYRICS_DATA_DIR", root);
    vi.stubEnv("LIVELYRICS_STORAGE", "local");
    const tempPath = path.join(root, "audio.part");
    await fs.writeFile(tempPath, "mock audio");
    audio = { tempPath, ext: "wav" };
  }
  const project = await createProject({ meta: input.meta, analysis: input.analysis, audio });
  return updateProject(project.id, (p) => {
    p.plan = plan;
    p.status = "ready";
  });
}

/** The provider's network: a queue of answers (global fetch, as the route uses it). */
function stubNetwork(...answers: Array<Response | (() => Response | Promise<Response>)>) {
  const queue = [...answers];
  const network = vi.fn<(url: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () => {
    const next = queue.shift();
    if (!next) throw new Error("unexpected provider request");
    return typeof next === "function" ? next() : next;
  });
  vi.stubGlobal("fetch", network);
  return network;
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const get = async (id: string) => {
  const res = await GET(new Request(`http://localhost/api/projects/${id}/ai-backgrounds`), ctx(id));
  return { status: res.status, body: (await res.json()) as AiBackgroundResponse & { error?: string } };
};
const post = async (id: string, body: unknown, headers: Record<string, string> = {}) => {
  const res = await POST(new Request(`http://localhost/api/projects/${id}/ai-backgrounds`, {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", ...headers },
    body: JSON.stringify(body),
  }), ctx(id));
  return { status: res.status, body: (await res.json()) as AiBackgroundResponse & { error?: string } };
};
const assetCtx = (id: string, assetId: string) => ({ params: Promise.resolve({ id, assetId }) });
const patch = async (id: string, assetId: string, body: unknown) => {
  const res = await patchAsset(new Request(`http://localhost/api/projects/${id}/assets/${assetId}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), assetCtx(id, assetId));
  return { status: res.status, body: (await res.json()) as { asset: Asset; assets: Asset[]; error?: string } };
};
const stored = async (id: string) => (await getProject(id))!;

describe("AI background state", () => {
  const blank = () => ({ assets: [] as Asset[] }) as unknown as Project;
  it.each([
    [{ used: 2 }, 2],
    [{ used: 1, calls: 4 }, 4],
    [{ used: 5, calls: 3 }, 5],
    [{ calls: -1 }, 0],
    [{ used: "x" }, 0],
    [null, 0],
  ])("restores %j as %d calls (the larger of the old used and calls)", (raw, calls) => {
    const project = blank();
    restoreBackgroundState(project, raw);
    expect(readBackgroundState(project).calls).toBe(calls);
  });

  it("never counts fewer calls than stills kept, and keeps a valid lease", () => {
    const project = { assets: [0, 1, 2].map((i) => ({ id: `a${i}`, origin: "ai-background", mimeType: "image/png" })) } as unknown as Project;
    restoreBackgroundState(project, { calls: 1, lease: { id: "lease", until: 123 } });
    expect(readBackgroundState(project)).toEqual({ calls: 3, lease: { id: "lease", until: 123 } });
    restoreBackgroundState(project, { calls: 1, lease: { id: 5, until: "soon" } });
    expect(readBackgroundState(project).lease).toBeUndefined();
  });
});

describe("AI background routes: feature off", () => {
  it("GET answers 200 with the stored stills without a key; POST is refused with no provider call", async () => {
    const project = await makeSong();
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    const network = stubNetwork();
    const status = await get(project.id);
    expect(status.status).toBe(200);
    expect(status.body).toMatchObject({ enabled: false, disabledReason: "no-key", kept: 0, maxKept: MAX_AI_BACKGROUNDS, calls: 0, maxCalls: MAX_AI_BACKGROUND_CALLS, running: false, assets: [] });
    expect(status.body.blocked).toContain("沒有設定生圖金鑰");
    expect(status.body.provider).toBeUndefined();
    const refused = await post(project.id, { expectCalls: 0 });
    expect(refused.status).toBe(403);
    expect(network).not.toHaveBeenCalled();
    expect((await get("nonexistentid")).status).toBe(404);
  });

  it("an open cloud deployment needs the password first", async () => {
    const project = await makeSong();
    vi.stubEnv("GEMINI_API_KEY", KEY);
    vi.stubEnv("VERCEL", "1");
    const network = stubNetwork();
    const status = await get(project.id);
    expect(status.body).toMatchObject({ enabled: false, disabledReason: "needs-password", provider: "gemini" });
    expect(status.body.blocked).toContain("LIVELYRICS_PASSWORD");
    expect((await post(project.id, { expectCalls: 0 })).status).toBe(403);
    vi.stubEnv("LIVELYRICS_PASSWORD", "pw");
    expect((await get(project.id)).body).toMatchObject({ enabled: true, provider: "gemini" });
    expect(network).not.toHaveBeenCalled();
  });

  it("a key with an invisible character blocks every press before any request", async () => {
    const project = await makeSong();
    vi.stubEnv("GEMINI_API_KEY", `${KEY}​`);
    const network = stubNetwork();
    expect((await get(project.id)).body).toMatchObject({ enabled: true, blocked: expect.stringContaining("金鑰格式不正確") });
    const refused = await post(project.id, { expectCalls: 0 });
    expect(refused.status).toBe(503);
    expect(network).not.toHaveBeenCalled();
    expect(readBackgroundState(await stored(project.id)).calls).toBe(0);
  });

  it("refuses a cross-site POST", async () => {
    const project = await makeSong();
    vi.stubEnv("GEMINI_API_KEY", KEY);
    const network = stubNetwork();
    expect((await post(project.id, { expectCalls: 0 }, { "sec-fetch-site": "cross-site", origin: "https://evil.example" })).status).toBe(403);
    expect((await post(project.id, { expectCalls: 0 }, { "sec-fetch-site": "", origin: "https://evil.example", host: "localhost" })).status).toBe(403);
    expect(network).not.toHaveBeenCalled();
  });
});

describe("AI background routes: one still per POST", () => {
  it("generates exactly one still, counts the call and stores it with a server-set origin", async () => {
    const project = await makeSong();
    vi.stubEnv("GEMINI_API_KEY", KEY);
    const network = stubNetwork(geminiImage());
    const before = await get(project.id);
    expect(before.body).toMatchObject({ enabled: true, provider: "gemini", kept: 0, calls: 0, running: false });
    expect(before.body.blocked).toBeUndefined();
    const res = await post(project.id, { expectCalls: 0 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ enabled: true, kept: 1, calls: 1, running: false, created: expect.any(String) });
    const asset = res.body.assets.find((a) => a.id === res.body.created)!;
    expect(asset).toMatchObject({ origin: "ai-background", tags: [AI_BACKGROUND_TAG], name: "AI 背景圖 1", mimeType: "image/png", kind: "image", width: 1376, height: 768 });
    expect(await fs.readFile(assetPath(project.id, asset))).toEqual(LANDSCAPE);
    expect(stageAssets(await stored(project.id))).toEqual([]);
    expect(network).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(network.mock.calls[0][1]?.body)).generationConfig.imageConfig.aspectRatio).toBe("16:9");
    expect(logs.some((l) => new RegExp(`ai-background job project=${project.id} provider=gemini model=\\S+ outcome=saved calls=1`).test(l))).toBe(true);
    expect(readBackgroundState(await stored(project.id))).toEqual({ calls: 1 });
  });

  it("asks for the output's shape (a portrait canvas gets a 9:16 still)", async () => {
    const project = await makeSong();
    await updateProject(project.id, (p) => {
      p.output = { ...p.output, width: 1080, height: 1920, preset: "portrait" };
    });
    vi.stubEnv("GEMINI_API_KEY", KEY);
    const network = stubNetwork(geminiImage(PORTRAIT));
    expect((await post(project.id, { expectCalls: 0 })).status).toBe(200);
    const body = JSON.parse(String(network.mock.calls[0][1]?.body));
    expect(body.generationConfig.imageConfig.aspectRatio).toBe("9:16");
    expect(body.contents[0].parts[0].text).toContain("9:16");
  });

  it("a stale expectCalls (another tab, a double click, a replay) answers 409 with no call and no write", async () => {
    const project = await makeSong();
    vi.stubEnv("GEMINI_API_KEY", KEY);
    const network = stubNetwork(geminiImage());
    await post(project.id, { expectCalls: 0 });
    const updatedAt = (await stored(project.id)).updatedAt;
    const replay = await post(project.id, { expectCalls: 0 });
    expect(replay).toMatchObject({ status: 409, body: { error: STALE_MESSAGE } });
    expect((await post(project.id, {})).status).toBe(400);
    expect((await post(project.id, { expectCalls: 1.5 })).status).toBe(400);
    expect(network).toHaveBeenCalledTimes(1);
    expect((await stored(project.id)).updatedAt).toBe(updatedAt);
  });

  it("keeps at most three; deleting one frees its place; a billed call is never given back", async () => {
    const project = await makeSong();
    vi.stubEnv("GEMINI_API_KEY", KEY);
    const network = stubNetwork(geminiImage(), geminiImage(), geminiImage(), geminiImage());
    for (let i = 0; i < MAX_AI_BACKGROUNDS; i++) expect((await post(project.id, { expectCalls: i })).status).toBe(200);
    const full = await get(project.id);
    expect(full.body).toMatchObject({ kept: 3, calls: 3, blocked: expect.stringContaining("請先刪除一張") });
    const refused = await post(project.id, { expectCalls: 3 });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain("請先刪除一張");
    expect(network).toHaveBeenCalledTimes(3);
    const second = full.body.assets.find((a) => a.name === "AI 背景圖 2")!;
    await removeAsset(project.id, second.id);
    const freed = await get(project.id);
    expect(freed.body).toMatchObject({ kept: 2, calls: 3 });
    expect(freed.body.blocked).toBeUndefined();
    const again = await post(project.id, { expectCalls: 3 });
    expect(again.body).toMatchObject({ kept: 3, calls: 4 });
    expect(again.body.assets.find((a) => a.id === again.body.created)?.name).toBe("AI 背景圖 2");
  });

  it("refuses the call after the lifetime ceiling", async () => {
    const project = await makeSong();
    await updateProject(project.id, (p) => writeBackgroundState(p, { calls: MAX_AI_BACKGROUND_CALLS }));
    vi.stubEnv("GEMINI_API_KEY", KEY);
    const network = stubNetwork();
    expect((await get(project.id)).body.blocked).toContain(`${MAX_AI_BACKGROUND_CALLS} 次`);
    expect((await post(project.id, { expectCalls: MAX_AI_BACKGROUND_CALLS })).status).toBe(409);
    expect(network).not.toHaveBeenCalled();
  });

  it("gives the call back when every answer was non-2xx (fallback hops and the final refusal)", async () => {
    const project = await makeSong();
    vi.stubEnv("GEMINI_API_KEY", KEY);
    stubNetwork(
      geminiError(404, "NOT_FOUND", "no such model"),
      geminiError(429, "RESOURCE_EXHAUSTED", "Quota exceeded for metric: free_tier_requests, limit: 0"),
    );
    const res = await post(project.id, { expectCalls: 0 });
    expect(res.status).toBe(502);
    expect(res.body.error).toContain("沒有生圖額度");
    expect(res.body.error).toContain("不計入");
    expect((await get(project.id)).body).toMatchObject({ calls: 0, running: false, kept: 0 });
    expect(logs.some((l) => /outcome=refunded calls=0/.test(l))).toBe(true);
  });

  it("counts a fallback that ends in a still once", async () => {
    const project = await makeSong();
    vi.stubEnv("GEMINI_API_KEY", KEY);
    const network = stubNetwork(geminiError(404, "NOT_FOUND", "a"), geminiImage());
    expect((await post(project.id, { expectCalls: 0 })).body).toMatchObject({ calls: 1, kept: 1 });
    expect(network).toHaveBeenCalledTimes(2);
  });

  it("gives the call back when no model exists", async () => {
    const project = await makeSong();
    vi.stubEnv("GEMINI_API_KEY", KEY);
    const network = stubNetwork(geminiError(404, "NOT_FOUND", "a"), geminiError(404, "NOT_FOUND", "b"));
    const res = await post(project.id, { expectCalls: 0 });
    expect(res.body.error).toContain("gemini-3.1-flash-lite-image");
    expect(network).toHaveBeenCalledTimes(2);
    expect((await get(project.id)).body.calls).toBe(0);
  });

  it("gives the call back when Gemini blocked the song's description, and says pressing again will not help", async () => {
    const project = await makeSong();
    vi.stubEnv("GEMINI_API_KEY", KEY);
    const network = stubNetwork(Response.json({ promptFeedback: { blockReason: "SAFETY" } }));
    const res = await post(project.id, { expectCalls: 0 });
    expect(res.status).toBe(422);
    expect(res.body.error).toContain("結果也會一樣");
    expect(res.body.error).toContain("不計入");
    expect(network).toHaveBeenCalledTimes(1);
    expect((await get(project.id)).body).toMatchObject({ calls: 0, running: false, kept: 0 });
    expect(logs.some((l) => /outcome=refunded calls=0/.test(l))).toBe(true);
  });
});

describe("AI background job: billed outcomes keep the call", () => {
  const network = (...answers: Array<Response | ((init: RequestInit) => Promise<Response>)>) => {
    const queue = [...answers];
    return vi.fn(async (_url: string, init: RequestInit) => {
      const next = queue.shift()!;
      return typeof next === "function" ? next(init) : next;
    });
  };

  it.each([
    ["a timeout", () => network((init) => new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true }))), 504],
    ["a 200 whose image was refused", () => network(Response.json({ candidates: [{ finishReason: "IMAGE_SAFETY" }] })), 502],
    ["a 200 without an image", () => network(Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "no" }] } }] })), 502],
    ["a rejected image", () => network(geminiImage(png(1024, 1024))), 502],
  ])("%s", async (_name, request, status) => {
    const project = await makeSong();
    const provider = backgroundProvider({ GEMINI_API_KEY: KEY }, request(), { timeoutMs: 20 })!;
    await expect(generateOneBackground(project.id, 0, provider)).rejects.toMatchObject({ status, billed: true });
    const after = await stored(project.id);
    expect(readBackgroundState(after)).toEqual({ calls: 1 });
    expect(after.assets).toEqual([]);
  });

  it("a failed save keeps the call, and a song deleted meanwhile does not get its folder back", async () => {
    const project = await makeSong();
    const provider: BackgroundProvider = {
      name: "gemini",
      generate: async () => {
        await deleteProject(project.id);
        return still();
      },
    };
    await expect(generateOneBackground(project.id, 0, provider)).rejects.toMatchObject({ status: 404, message: expect.stringContaining("已經被刪除") });
    await expect(fs.stat(projectDir(project.id))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("an unbilled provider error gives the call back; a billed one keeps it", async () => {
    const project = await makeSong();
    const failing = (billed: boolean): BackgroundProvider => ({ name: "gemini", generate: async () => Promise.reject(new AiBackgroundError(502, "x", billed, "m")) });
    await expect(generateOneBackground(project.id, 0, failing(false))).rejects.toMatchObject({ billed: false });
    expect(readBackgroundState(await stored(project.id))).toEqual({ calls: 0 });
    await expect(generateOneBackground(project.id, 0, failing(true))).rejects.toMatchObject({ billed: true });
    expect(readBackgroundState(await stored(project.id))).toEqual({ calls: 1 });
    // a plain error (a bug, an unexpected throw) keeps the call too
    await expect(generateOneBackground(project.id, 1, { name: "gemini", generate: async () => Promise.reject(new Error("boom")) })).rejects.toThrow("boom");
    expect(readBackgroundState(await stored(project.id))).toEqual({ calls: 2 });
  });
});

describe("AI background job: one request at a time", () => {
  it("refuses a concurrent request and reports it running", async () => {
    const project = await makeSong();
    vi.stubEnv("GEMINI_API_KEY", KEY);
    const gate = Promise.withResolvers<GeneratedImage>();
    const started = Promise.withResolvers<void>();
    const provider: BackgroundProvider = { name: "gemini", generate: vi.fn(() => { started.resolve(); return gate.promise; }) };
    const first = generateOneBackground(project.id, 0, provider);
    await started.promise;
    try {
      await expect(generateOneBackground(project.id, 0, provider)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("正在生成") });
      await expect(generateOneBackground(project.id, 1, provider)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("正在生成") });
      expect((await get(project.id)).body).toMatchObject({ running: true, calls: 1, blocked: expect.stringContaining("正在生成") });
    } finally {
      gate.resolve(still());
    }
    await first;
    expect(provider.generate).toHaveBeenCalledTimes(1);
    expect((await get(project.id)).body).toMatchObject({ running: false, calls: 1, kept: 1 });
  });

  it("a killed request's lease expires on its own; a live one blocks", async () => {
    const project = await makeSong();
    vi.stubEnv("GEMINI_API_KEY", KEY);
    await updateProject(project.id, (p) => writeBackgroundState(p, { calls: 1, lease: { id: "dead", until: Date.now() + LEASE_MS } }));
    stubNetwork(geminiImage());
    expect((await get(project.id)).body.running).toBe(true);
    expect((await post(project.id, { expectCalls: 1 })).status).toBe(409);
    await updateProject(project.id, (p) => writeBackgroundState(p, { calls: 1, lease: { id: "dead", until: Date.now() - 1 } }));
    expect((await get(project.id)).body).toMatchObject({ running: false });
    expect((await post(project.id, { expectCalls: 1 })).body).toMatchObject({ calls: 2, kept: 1, running: false });
    expect(readBackgroundState(await stored(project.id)).lease).toBeUndefined();
  });

  it("a stale stored processing status does not block; a missing design does", async () => {
    const project = await makeSong();
    vi.stubEnv("GEMINI_API_KEY", KEY);
    await updateProject(project.id, (p) => {
      p.status = "processing";
    });
    stubNetwork(geminiImage());
    expect((await post(project.id, { expectCalls: 0 })).status).toBe(200);
    await updateProject(project.id, (p) => {
      p.status = "ready";
      p.plan = null;
    });
    const refused = await post(project.id, { expectCalls: 1 });
    expect(refused).toMatchObject({ status: 409, body: { error: "主視覺設計完成後才能生成背景圖。" } });
  });
});

describe("AI background stills in the asset routes", () => {
  it("serves a stored still like any other asset, with or without a key", async () => {
    const project = await makeSong();
    vi.stubEnv("GEMINI_API_KEY", KEY);
    stubNetwork(geminiImage());
    const { body } = await post(project.id, { expectCalls: 0 });
    const asset = body.assets[0];
    const url = `http://localhost/api/projects/${project.id}/assets/${asset.id}`;
    const withKey = await getAsset(new Request(url), assetCtx(project.id, asset.id));
    await withKey.arrayBuffer();
    vi.stubEnv("GEMINI_API_KEY", "");
    for (const target of [url, `${url}?ai-background=1`]) {
      const res = await getAsset(new Request(target), assetCtx(project.id, asset.id));
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe(withKey.headers.get("cache-control"));
      expect(Buffer.from(await res.arrayBuffer())).toEqual(LANDSCAPE);
    }
    expect((await headAsset(new Request(url, { method: "HEAD" }), assetCtx(project.id, asset.id))).status).toBe(200);
    expect(stageAssetFileUrl(project, asset)).toBe(`/api/projects/${project.id}/assets/${asset.id}`);
    expect((await get(project.id)).body).toMatchObject({ enabled: false, kept: 1, assets: [expect.objectContaining({ id: asset.id })] });
  });

  it("PATCH stageOff switches a generated still on and off stage; nothing else takes it, and origin never comes from input", async () => {
    const project = await makeSong();
    vi.stubEnv("GEMINI_API_KEY", KEY);
    stubNetwork(geminiImage());
    const { body } = await post(project.id, { expectCalls: 0 });
    const still = body.assets[0];
    const off = await patch(project.id, still.id, { stageOff: true });
    expect(off.status).toBe(200);
    expect(off.body.asset).toMatchObject({ stageOff: true, origin: "ai-background" });
    expect(isStageBackground(off.body.asset)).toBe(false);
    const on = await patch(project.id, still.id, { stageOff: false });
    expect(on.body.asset.stageOff).toBeUndefined();
    expect(isStageBackground(on.body.asset)).toBe(true);
    expect((await patch(project.id, still.id, { stageOff: "yes" })).status).toBe(400);
    const relabel = await patch(project.id, still.id, { tags: [], kind: "logo", origin: null });
    expect(relabel.body.asset).toMatchObject({ kind: "image", tags: [AI_BACKGROUND_TAG], origin: "ai-background" });

    // an ordinary upload that claims to be a generated still
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(png(320, 180))], { type: "image/png" }), "mine.png");
    form.set("meta", JSON.stringify({ width: 320, height: 180, origin: "ai-background", stageOff: true, tags: [AI_BACKGROUND_TAG, "mv"] }));
    const uploaded = await uploadAsset(new Request(`http://localhost/api/projects/${project.id}/assets`, { method: "POST", body: form }), ctx(project.id));
    expect(uploaded.status).toBe(201);
    const mine = ((await uploaded.json()) as { asset: Asset }).asset;
    expect(mine.origin).toBeUndefined();
    expect(mine.stageOff).toBeUndefined();
    expect(mine.tags).toEqual(["mv"]);
    expect((await patch(project.id, mine.id, { stageOff: true })).status).toBe(400);
    const claimed = await patch(project.id, mine.id, { origin: "ai-background", tags: [AI_BACKGROUND_TAG, "x"] });
    expect(claimed.body.asset.origin).toBeUndefined();
    expect(claimed.body.asset.tags).toEqual(["x"]);
    expect((await get(project.id)).body.kept).toBe(1);
  });

  it("api.setAiBackgroundStage sends the switch as an asset PATCH", async () => {
    const network = vi.fn(async () => Response.json({ asset: { id: "a1" }, assets: [] }));
    vi.stubGlobal("fetch", network);
    await expect(api.setAiBackgroundStage("p1", "a1", false)).resolves.toEqual({ asset: { id: "a1" }, assets: [] });
    expect(network).toHaveBeenCalledWith("/api/projects/p1/assets/a1", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ stageOff: true }) }));
    await api.setAiBackgroundStage("p1", "a1", true);
    expect(network).toHaveBeenLastCalledWith("/api/projects/p1/assets/a1", expect.objectContaining({ body: JSON.stringify({ stageOff: false }) }));
  });
});

describe("AI background job: cloud storage", () => {
  it("stores the still in Vercel Blob, records it through the SQL store and refuses a parallel request", async () => {
    const db = await createTestDatabase();
    const blob = createFakeBlob();
    setStoresForTesting({ mode: "cloud", docs: createSqlDocumentStore(db.client, { retryDelayMs: 0 }), files: createBlobFileStore(blob) });
    try {
      const project = await makeSong(blob.put("audio/song.wav", "mock audio", "audio/wav"));
      const gate = Promise.withResolvers<GeneratedImage>();
      const started = Promise.withResolvers<void>();
      const provider: BackgroundProvider = { name: "gemini", generate: vi.fn(() => { started.resolve(); return gate.promise; }) };
      let first: Promise<{ project: Project; created: string }> | undefined;
      try {
        first = generateOneBackground(project.id, 0, provider);
        await Promise.race([started.promise, first]);
        await expect(generateOneBackground(project.id, 0, provider)).rejects.toMatchObject({ status: 409 });
      } finally {
        gate.resolve(still());
      }
      const { project: saved, created } = await first!;
      const asset = saved.assets.find((a) => a.id === created)!;
      expect(asset.blob?.pathname).toMatch(new RegExp(`^projects/${project.id}/`));
      expect(asset.origin).toBe("ai-background");
      expect(readBackgroundState(saved)).toEqual({ calls: 1 });
      expect(provider.generate).toHaveBeenCalledTimes(1);
      const response = await getAsset(new Request("http://localhost"), assetCtx(saved.id, asset.id));
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(asset.blob?.url);
    } finally {
      await db.close();
    }
  }, 30_000);
});

describe("AI background prompt", () => {
  function auditEight() {
    const songs = AUDIT_SONGS.map((s) => ({ key: s.key, input: auditInput(s) }));
    const emo = { key: "emo", title: "浴室的燈", artist: "灰燼日記", tags: ["emo", "screamo", "post-hardcore"], type: "Group" as const, lines: [] };
    songs.push({ key: "emo", input: { ...auditInput(AUDIT_SONGS[0]), meta: demoMeta({ title: emo.title, artist: emo.artist }), lyrics: parseLyricsText(EMO_LRC, "user"), publicInfo: auditPublicInfo(emo) } });
    return songs;
  }
  const asProject = (i: ReturnType<typeof auditEight>[number]["input"], p: DesignPlan | null = offlineDesign(i)) =>
    ({ id: "x", meta: i.meta, analysis: i.analysis, lyrics: i.lyrics, plan: p, research: { publicInfo: i.publicInfo }, assets: [] }) as unknown as Project;

  it("never quotes the title, the artist or a lyric line, and names colours in words for all eight audit songs", () => {
    for (const { key, input: song } of auditEight()) {
      const project = asProject(song);
      for (const shape of ["landscape", "portrait", "square"] as const) {
        for (let i = 0; i < MAX_AI_BACKGROUNDS; i++) {
          const prompt = backgroundPrompt(project, i, shape);
          expect(prompt, key).not.toContain(song.meta.title);
          expect(prompt, key).not.toContain(song.meta.artist);
          for (const line of song.lyrics.lines) expect(prompt, `${key}: ${line.text}`).not.toContain(line.text.trim());
          expect(prompt, key).not.toMatch(/#[0-9a-f]{6}|OKLCH/i);
          expect(prompt, key).toMatch(/No text, letters.*no people or faces; no pure white/);
        }
      }
    }
  });

  it("round 36: as the main picture the prompt asks for a whole picture with a calm, darker place for the words", () => {
    for (const { key, input: song } of auditEight()) {
      const project = asProject(song);
      for (const shape of ["landscape", "portrait", "square"] as const) {
        for (let i = 0; i < MAX_AI_BACKGROUNDS; i++) {
          const prompt = backgroundPrompt(project, i, shape, { plate: true });
          // the same privacy and safety lines as the texture's prompt
          expect(prompt, key).not.toContain(song.meta.title);
          expect(prompt, key).not.toContain(song.meta.artist);
          for (const line of song.lyrics.lines) expect(prompt, `${key}: ${line.text}`).not.toContain(line.text.trim());
          expect(prompt, key).not.toMatch(/#[0-9a-f]{6}|OKLCH/i);
          expect(prompt, key).toMatch(/No text, letters.*no people or faces; no pure white/);
          // a picture, not a near-black texture
          expect(prompt, key).toContain("a complete picture with depth");
          expect(prompt, key).toContain("because the lyrics sit there");
          expect(prompt, key).not.toMatch(/near-black ground|under a quarter of the frame|flat and empty/);
        }
      }
    }
    const project = asProject(input, plan);
    // the texture's prompt is what it was
    expect(backgroundPrompt(project, 0, "landscape", { plate: false })).toBe(backgroundPrompt(project, 0, "landscape"));
    expect(backgroundPrompt(project, 0, "landscape", { plate: true })).not.toBe(backgroundPrompt(project, 0, "landscape"));
    // the arc and the wall's world are shared
    const peak = backgroundPrompt(project, 2, "landscape", { plate: true });
    expect(peak).toContain("the peak");
    expect(peak).toContain("city skyline");
    expect(backgroundPrompt(project, 0, "portrait", { plate: true })).toMatch(/9:16 portrait.*The lower half is calm, darker/);
  });

  it("follows the song's arc and the wall's form, and keeps the lyric zone dark", () => {
    const project = asProject(input, plan);
    const [opening, build, peak] = [0, 1, 2].map((i) => backgroundPrompt(project, i, "landscape"));
    expect(opening).toContain("calm establishing plate");
    expect(build).toContain("the build");
    expect(peak).toContain("the peak");
    expect(new Set([opening, build, peak]).size).toBe(3);
    // city pop's wall is the skyline form: the plate belongs to the same world
    expect(plan.sceneProgram?.recipe?.startsWith("skyline/")).toBe(true);
    expect(opening).toContain("city skyline");
    expect(opening).toMatch(/16:9 landscape/);
    expect(opening).toMatch(/centre and the whole lower third stay dark, flat and empty/);
    const portrait = backgroundPrompt(project, 0, "portrait");
    expect(portrait).toMatch(/9:16 portrait/);
    expect(portrait).toContain("whole lower half stays dark");
    expect(backgroundPrompt(project, 0, "square")).toMatch(/square 1:1/);
    // without a scene program the motif comes from the song's imagery or its genre family
    const noWall = backgroundPrompt(asProject(input, { ...plan, sceneProgram: null }), 0);
    expect(noWall).not.toContain("city skyline with a few lit windows");
    expect(noWall).toMatch(/Motif: \S/);
  });

  it("takes colours by role and never makes the lyric ink the subject", () => {
    const ballad = auditInput(auditSong("ballad"));
    const base = offlineDesign(ballad);
    const reordered: DesignPlan = {
      ...base,
      keyVisual: { ...base.keyVisual, palette: [
        { hex: "#0b0629", role: "背景", name: "a" },
        { hex: "#f4f0f8", role: "歌詞", name: "b" },
        { hex: "#ee69c2", role: "主色", name: "c" },
        { hex: "#59d0d6", role: "點綴", name: "d" },
      ] },
      // a bad colorway that puts the lyric ink in the primary slot
      sections: base.sections.map((s) => ({ ...s, colorway: ["#0b0629", "#f4f0f8", "#59d0d6"] as [string, string, string], lyricColor: "#f4f0f8" })),
    };
    const prompt = backgroundPrompt(asProject(ballad, reordered), 0);
    expect(prompt).toContain("soft shapes of vivid magenta light");
    expect(prompt).not.toMatch(/near-white light/);
    expect(prompt).toContain("near-black ground with a deep violet cast");
  });
});

// ---------------------------------------------------------------------------
// round 32: the band's own pictures as style references
// ---------------------------------------------------------------------------

const COVER_JPG = new Uint8Array(readFileSync(path.join(process.cwd(), "fixtures/visuals/cover.jpg")));
const STILL_JPG = new Uint8Array(readFileSync(path.join(process.cwd(), "fixtures/visuals/still.jpg")));

function found(kind: "cover" | "mv" | "keyvisual" | "logo" | "live", bytes: Uint8Array, hash: string): IncomingVisual {
  return {
    ext: "jpg",
    bytes,
    item: {
      kind: "image",
      name: `研究找到的 ${kind}`,
      mimeType: "image/jpeg",
      width: 600,
      height: 600,
      bytes: bytes.length,
      createdAt: "2026-09-30T00:00:00Z",
      provenance: { kind, imageUrl: `https://example.org/${hash}.jpg`, foundBy: "claude", fetchedAt: "2026-09-30T00:00:00Z", authorization: "尚未確認樂團授權：只當設計參考，不上台" },
      use: "reference",
      useSetBy: "auto",
      hash,
    },
  };
}

async function addMood(id: string, bytes: Uint8Array, name: string, type = "image/jpeg"): Promise<string> {
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array(bytes)], { type }), name);
  form.set("meta", JSON.stringify({ width: 600, height: 600 }));
  const res = await uploadMood(new Request(`http://localhost/api/projects/${id}/moodboard`, { method: "POST", body: form }), ctx(id));
  expect(res.status).toBe(201);
  return ((await res.json()) as { image: Asset }).image.id;
}

describe("AI background references: which pictures", () => {
  const image = (id: string, over: Record<string, unknown> = {}) => ({ id, name: id, kind: "image", file: `${id}.jpg`, mimeType: "image/jpeg", bytes: 1000, createdAt: "", ...over }) as never;
  const collected = (id: string, kind: string, over: Record<string, unknown> = {}) => ({ ...(image(id, over) as object), provenance: { kind }, use: "reference", useSetBy: "auto", hash: id }) as never;

  it("offers the album cover first, then the mood board (the band's, then the song's), then a key visual: three at most", () => {
    const project = {
      collected: [collected("kv", "keyvisual"), collected("cover1", "cover"), collected("cover2", "cover")],
      bandMoodboard: [image("band1")],
      moodboard: [image("own1"), image("own2")],
    };
    expect(referenceCandidates(project).map((r) => `${r.kind}:${r.id}${r.scope ? `:${r.scope}` : ""}`)).toEqual(["cover:cover1", "moodboard:band1:band", "moodboard:own1"]);
    expect(referenceCandidates({ collected: [collected("kv", "keyvisual"), collected("cover1", "cover"), collected("cover2", "cover")] }).map((r) => r.id)).toEqual(["cover1", "kv", "cover2"]);
    expect(referenceCandidates(project)).toHaveLength(MAX_AI_REFERENCES);
    expect(referenceCandidates(null)).toEqual([]);
    expect(referenceCandidates({})).toEqual([]);
  });

  it("never offers people, lettering, animations or files the server would have to shrink", () => {
    const project = {
      collected: [collected("mv", "mv"), collected("logo", "logo"), collected("live", "live"), collected("huge", "cover", { bytes: MAX_AI_REFERENCE_BYTES + 1 })],
      moodboard: [image("gif", { mimeType: "image/gif" }), image("empty", { bytes: 0 }), image("ok", { mimeType: "image/webp" })],
    };
    expect(referenceCandidates(project).map((r) => r.id)).toEqual(["ok"]);
  });

  it("reads a request's ids as a short list of short strings", () => {
    expect(requestedReferences(["a", "a", "b", 3, "", "x".repeat(65), "c", "d"])).toEqual(["a", "b", "c"]);
    expect(requestedReferences("a")).toEqual([]);
    expect(requestedReferences(undefined)).toEqual([]);
  });

  it("says what the pictures are for, and what may not be taken from them", () => {
    const one = referenceBrief(["cover"]);
    expect(one).toContain("image 1 is an album cover");
    expect(one).toContain("a style reference");
    const three = referenceBrief(["cover", "moodboard", "keyvisual"]);
    expect(three).toContain("image 1 is an album cover, image 2 is a mood-board picture, image 3 is a key visual");
    for (const brief of [one, three]) {
      expect(brief).toMatch(/Do not copy or redraw/);
      expect(brief).toMatch(/lettering, logo, person or face/);
      expect(brief).toMatch(/brightness or colours/);
    }
    // the plate's own rules stay last, and the text still names nothing of the song
    const project = { ...({ id: "x", assets: [] } as unknown as Project), meta: input.meta, analysis: input.analysis, lyrics: input.lyrics, research: null, plan } as Project;
    const prompt = backgroundPrompt(project, 0, "landscape", { references: ["cover", "moodboard"] });
    expect(prompt).toContain("References: the attached images are this band's own artwork");
    expect(prompt.trim().endsWith("no pure white, glare or lens flare.")).toBe(true);
    expect(backgroundPrompt(project, 0, "landscape")).not.toContain("References:");
    expect(prompt).not.toContain(input.meta.title);
    expect(prompt).not.toContain(input.meta.artist);
  });
});

describe("AI background references: the job and the route", () => {
  async function songWithPictures() {
    const project = await makeSong();
    const { added } = await storeCollected(project.id, [found("cover", COVER_JPG, "aaaaaaaaaaaaaaaa"), found("mv", STILL_JPG, "bbbbbbbbbbbbbbbb")]);
    const moodId = await addMood(project.id, STILL_JPG, "mood.jpg");
    const coverId = added.find((c) => c.provenance.kind === "cover")!.id;
    const mvId = added.find((c) => c.provenance.kind === "mv")!.id;
    return { id: project.id, coverId, moodId, mvId };
  }
  const recorder = () => {
    const calls: Array<{ prompt: string; references?: readonly { mediaType: string; data: string }[] }> = [];
    const provider: BackgroundProvider = {
      name: "gemini",
      references: true,
      generate: async (request) => {
        calls.push(request);
        return still();
      },
    };
    return { calls, provider };
  };

  it("sends the pictures the page named, in the candidates' order, and says so in the prompt, the answer and the library", async () => {
    const song = await songWithPictures();
    const { calls, provider } = recorder();
    const result = await generateOneBackground(song.id, 0, provider, { references: [song.moodId, song.coverId] });
    expect(result.referencesSent).toBe(2);
    expect(calls).toHaveLength(1);
    expect(calls[0].references).toEqual([
      { mediaType: "image/jpeg", data: Buffer.from(COVER_JPG).toString("base64") },
      { mediaType: "image/jpeg", data: Buffer.from(STILL_JPG).toString("base64") },
    ]);
    expect(calls[0].prompt).toContain("image 1 is an album cover, image 2 is a mood-board picture");
    const asset = result.project.assets.find((a) => a.id === result.created)!;
    expect(asset.tags).toEqual([AI_BACKGROUND_TAG, AI_REFERENCE_TAG]);
    expect(asset.origin).toBe("ai-background");
    expect(isStageBackground(asset)).toBe(true);
    // no picture's bytes in a log line
    for (const line of logs) expect(line).not.toContain(Buffer.from(COVER_JPG).toString("base64").slice(0, 60));
  });

  it("sends nothing the operator was not shown: an MV still, an unknown id, a picture removed since", async () => {
    const song = await songWithPictures();
    const { calls, provider } = recorder();
    const result = await generateOneBackground(song.id, 0, provider, { references: [song.mvId, "nope", song.coverId] });
    expect(result.referencesSent).toBe(1);
    expect(calls[0].references).toHaveLength(1);
    expect(calls[0].prompt).toContain("image 1 is an album cover");
    // the cover's file is gone: left out, the still is made from the description alone
    const project = await stored(song.id);
    await fs.rm(assetPath(song.id, project.collected!.find((c) => c.id === song.coverId)!));
    expect(await loadReferences(project, [song.coverId])).toEqual([]);
    const second = await generateOneBackground(song.id, 1, provider, { references: [song.coverId] });
    expect(second.referencesSent).toBe(0);
    expect(calls[1].references).toBeUndefined();
    expect(calls[1].prompt).not.toContain("References:");
    expect(second.project.assets.find((a) => a.id === second.created)!.tags).toEqual([AI_BACKGROUND_TAG]);
  });

  it("without names, or with a provider that takes no pictures, the request is the text description alone", async () => {
    const song = await songWithPictures();
    const { calls, provider } = recorder();
    expect((await generateOneBackground(song.id, 0, provider)).referencesSent).toBe(0);
    expect((await generateOneBackground(song.id, 1, provider, { references: [] })).referencesSent).toBe(0);
    const openai: BackgroundProvider = { name: "openai", references: false, generate: provider.generate };
    expect((await generateOneBackground(song.id, 2, openai, { references: [song.coverId, song.moodId] })).referencesSent).toBe(0);
    for (const call of calls) {
      expect(call.references).toBeUndefined();
      expect(call.prompt).not.toContain("References:");
    }
  });

  it("the route says whether pictures can be sent, takes their ids, and answers how many went", async () => {
    const song = await songWithPictures();
    vi.stubEnv("GEMINI_API_KEY", KEY);
    expect((await get(song.id)).body.references).toBe(true);
    const network = stubNetwork(geminiImage());
    const answer = await post(song.id, { expectCalls: 0, references: [song.coverId, song.moodId] });
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ referencesSent: 2, kept: 1, calls: 1, references: true });
    const [url, init] = network.mock.calls[0];
    expect(String(url)).toContain("/v1beta/models/gemini-nano-banana-2.1:generateContent");
    const parts = (JSON.parse(String(init!.body)) as { contents: Array<{ parts: Array<Record<string, unknown>> }> }).contents[0].parts;
    expect(parts).toHaveLength(3);
    expect(typeof parts[0].text).toBe("string");
    expect(parts[1]).toEqual({ inline_data: { mime_type: "image/jpeg", data: Buffer.from(COVER_JPG).toString("base64") } });
    // OpenAI: the page is told pictures cannot be sent
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "sk-test-0000000000000000");
    expect((await get(song.id)).body.references).toBeUndefined();
    // no key: no flag either
    vi.stubEnv("OPENAI_API_KEY", "");
    expect((await get(song.id)).body.references).toBeUndefined();
  });
});
