import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/projects/[id]/ai-backgrounds/route";
import { GET as getAsset } from "@/app/api/projects/[id]/assets/[assetId]/route";
import { AI_BACKGROUND_TAG, MAX_AI_BACKGROUNDS } from "@/lib/ai-background";
import { stageAssets } from "@/lib/asset-scope";
import type { Project } from "@/lib/types";
import { generateProjectBackgrounds } from "./ai-background-job";
import { backgroundProvider, IMAGE_MODELS, type GeneratedImage } from "./ai-background-provider";
import { backgroundStatus } from "./ai-background-state";
import { patchAssetInList } from "./asset-routes";
import { backgroundPrompt } from "./designer/background-prompt";
import { offlineDesign } from "./designer/offline";
import { auditInput, auditSong } from "./designer/testing/audit-songs";
import { assetPath, createProject, getProject, removeAsset, updateProject } from "./storage";
import { setStoresForTesting } from "./store";
import { createBlobFileStore } from "./store/blob-files";
import { createSqlDocumentStore } from "./store/sql-docs";
import { createFakeBlob } from "./store/testing/fake-blob";
import { createTestDatabase } from "./store/testing/pglite";
import { encodePng } from "./thumb";

const width = 512;
const height = 288;
const png = encodePng(width, height, new Uint8Array(width * height * 3).fill(80));
const encoded = png.toString("base64");
const image: GeneratedImage = { bytes: png, fileName: "stage.png", width, height };
const input = auditInput(auditSong("citypop"));
const plan = offlineDesign(input);
const mockEnv = { GEMINI_API_KEY: "mock" };
let root: string | undefined;

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setStoresForTesting(null);
  if (root) await fs.rm(root, { recursive: true, force: true });
  root = undefined;
});

describe("AI background providers", () => {
  it("selects Gemini first, requests one widescreen image and ignores thought content", async () => {
    const request = vi.fn(async () => Response.json({ candidates: [{ content: { parts: [
      { thought: true, inlineData: { data: "unused" } },
      { inlineData: { data: encoded } },
    ] } }] }));
    const provider = backgroundProvider({ ...mockEnv, OPENAI_API_KEY: "mock" }, request)!;
    await expect(provider.generate("fixture")).resolves.toMatchObject(image);
    expect(request).toHaveBeenCalledWith(expect.stringContaining(`${IMAGE_MODELS.gemini}:generateContent`), expect.objectContaining({
      method: "POST",
      body: expect.stringContaining('"aspectRatio":"16:9"'),
    }));
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("uses the OpenAI Images REST API when that is the only key", async () => {
    const request = vi.fn(async () => Response.json({ data: [{ b64_json: encoded }] }));
    await expect(backgroundProvider({ GEMINI_API_KEY: " ", OPENAI_API_KEY: "mock" }, request)?.generate("fixture"))
      .resolves.toMatchObject({ width, height });
    expect(request).toHaveBeenCalledWith("https://api.openai.com/v1/images/generations", expect.objectContaining({
      body: expect.stringContaining('"size":"1536x864"'),
    }));
  });

  it("makes no request without a key, including direct GET and POST", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    expect(backgroundProvider()).toBeNull();
    const ctx = { params: Promise.resolve({ id: "never-read" }) };
    expect((await GET(new Request("http://localhost"), ctx)).status).toBe(404);
    expect((await POST(new Request("http://localhost", { method: "POST" }), ctx)).status).toBe(404);
    expect(request).not.toHaveBeenCalled();
  });

  it("aborts at the request deadline without retrying an uncertain charge", async () => {
    const request = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_, reject) => {
      const keepAlive = setTimeout(() => reject(new Error("timeout did not abort fetch")), 750);
      init?.signal?.addEventListener("abort", () => {
        clearTimeout(keepAlive);
        reject(init.signal?.reason);
      }, { once: true });
    }));
    await expect(backgroundProvider(mockEnv, request, 15)?.generate("test")).rejects.toMatchObject({ status: 504 });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([400, 401, 403])("keeps provider errors private for HTTP %d", async (status) => {
    const request = vi.fn(async () => new Response("模擬供應商內文", { status }));
    await expect(backgroundProvider(mockEnv, request)?.generate("test"))
      .rejects.toMatchObject({ status: 502, message: expect.stringContaining("請確認伺服器的 API 金鑰") });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("retries an explicit rate limit only once", async () => {
    const request = vi.fn(async () => new Response(null, { status: 429, headers: { "Retry-After": "0" } }));
    await expect(backgroundProvider(mockEnv, request)?.generate("test")).rejects.toMatchObject({ status: 429 });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each([
    { data: [{ b64_json: "%%%%" }] },
    { data: [{ b64_json: encoded }, { b64_json: encoded }] },
    { data: [{ b64_json: png.subarray(0, 33).toString("base64") }] },
    { data: [{ url: "https://example.com/unsupported-image.jpg" }] },
  ])("rejects malformed, truncated, or unexpected provider output", async (body) => {
    const request = vi.fn(async () => Response.json(body));
    await expect(backgroundProvider({ OPENAI_API_KEY: "mock" }, request)?.generate("test")).rejects.toMatchObject({ status: 502 });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("uses the final palette and controlled genre and imagery, without quoting the song", () => {
    const project = { meta: input.meta, analysis: input.analysis, lyrics: input.lyrics, plan, research: { publicInfo: input.publicInfo } } as Project;
    const prompt = backgroundPrompt(project, 0);
    expect(prompt).toContain("city pop");
    expect(prompt).toContain("OKLCH");
    expect(prompt).toContain(plan.keyVisual.palette[1].hex);
    expect(prompt).toMatch(/16:9.*left third.*lower third.*No pure white.*logos.*close-up faces/);
    expect(prompt).not.toContain(project.meta.title);
    for (const line of project.lyrics.lines) expect(prompt).not.toContain(line.text);
    expect(backgroundPrompt(project, 1)).toContain("right third");
  });
});

async function makeSong(cloudAudio?: { url: string; pathname: string }) {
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

describe("one generation job per song", () => {
  it("saves the asset locally, preserves its source tag, and reuses the previous purchase", async () => {
    const project = await makeSong();
    const provider = { generate: vi.fn(async () => image) };
    const saved = await generateProjectBackgrounds(project.id, 1, provider);
    const asset = saved.assets[0];
    expect(await fs.readFile(assetPath(project.id, asset))).toEqual(png);
    expect(stageAssets(saved)).toEqual([]);
    expect(patchAssetInList([asset], asset.id, { tags: [], kind: "logo" })).toMatchObject({ kind: "image", tags: [AI_BACKGROUND_TAG] });
    await generateProjectBackgrounds(project.id, 1, provider);
    await removeAsset(project.id, asset.id);
    await generateProjectBackgrounds(project.id, 1, provider);
    expect(backgroundStatus((await getProject(project.id))!)).toMatchObject({ saved: 0, used: 1 });
    expect(provider.generate).toHaveBeenCalledTimes(1);
  });

  it("leaves the original pixels available in the library when the stage feature is off", async () => {
    const project = await makeSong();
    const { assets: [asset] } = await generateProjectBackgrounds(project.id, 1, { generate: async () => image });
    const url = `http://localhost/api/projects/${project.id}/assets/${asset.id}`;
    const ctx = { params: Promise.resolve({ id: project.id, assetId: asset.id }) };
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    expect((await getAsset(new Request(`${url}?ai-background=1`), ctx)).status).toBe(404);
    const library = await getAsset(new Request(url), ctx);
    expect(library.status).toBe(200);
    expect(Buffer.from(await library.arrayBuffer())).toEqual(png);
    vi.stubEnv("GEMINI_API_KEY", "mock");
    const stage = await getAsset(new Request(`${url}?ai-background=1`), ctx);
    expect(stage.status).toBe(200);
    expect(Buffer.from(await stage.arrayBuffer())).toEqual(png);
  });

  it("blocks over-limit and cross-origin requests before contacting a provider", async () => {
    vi.stubEnv("GEMINI_API_KEY", "mock");
    const providerFetch = vi.fn();
    vi.stubGlobal("fetch", providerFetch);
    const ctx = { params: Promise.resolve({ id: "never-read" }) };
    const post = (target: number, origin?: string) => POST(new Request("http://localhost/api", {
      method: "POST",
      headers: { "content-type": "application/json", ...(origin ? { origin } : {}) },
      body: JSON.stringify({ target }),
    }), ctx);
    expect((await post(MAX_AI_BACKGROUNDS + 1)).status).toBe(400);
    expect((await post(1, "https://example.com")).status).toBe(403);
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it("retains successful images after a failure and only generates the missing images when asked again", async () => {
    const project = await makeSong();
    const provider = { generate: vi.fn().mockResolvedValueOnce(image).mockRejectedValueOnce(new Error("stub failed")).mockResolvedValue(image) };
    await expect(generateProjectBackgrounds(project.id, 3, provider)).rejects.toThrow("stub failed");
    expect(backgroundStatus((await getProject(project.id))!)).toMatchObject({ saved: 1, running: false });
    const saved = await generateProjectBackgrounds(project.id, 3, provider);
    expect(backgroundStatus(saved)).toMatchObject({ saved: 3, remaining: 0 });
    await generateProjectBackgrounds(project.id, 3, provider);
    expect(provider.generate).toHaveBeenCalledTimes(4);
  });

  it("uses the same asset route with Vercel Blob and blocks parallel requests through the SQL store", async () => {
    const db = await createTestDatabase();
    const blob = createFakeBlob();
    setStoresForTesting({ mode: "cloud", docs: createSqlDocumentStore(db.client, { retryDelayMs: 0 }), files: createBlobFileStore(blob) });
    try {
      const project = await makeSong(blob.put("audio/song.wav", "mock audio", "audio/wav"));
      const gate = Promise.withResolvers<GeneratedImage>();
      const started = Promise.withResolvers<void>();
      const provider = { generate: vi.fn(() => { started.resolve(); return gate.promise; }) };
      let first: Promise<Project> | undefined;
      try {
        first = generateProjectBackgrounds(project.id, 1, provider);
        await Promise.race([started.promise, first]);
        await expect(generateProjectBackgrounds(project.id, 1, provider)).rejects.toMatchObject({ status: 409 });
      } finally {
        gate.resolve(image);
      }
      const saved = await first!;
      expect(saved.assets[0].blob?.pathname).toMatch(new RegExp(`^projects/${project.id}/`));
      expect(provider.generate).toHaveBeenCalledTimes(1);
      const response = await getAsset(new Request("http://localhost"), { params: Promise.resolve({ id: saved.id, assetId: saved.assets[0].id }) });
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(saved.assets[0].blob?.url);
    } finally {
      await db.close();
    }
  }, 30_000);
});
