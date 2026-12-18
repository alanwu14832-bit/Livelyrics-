// AI 背景圖 provider layer: request bodies, model fallback, error mapping, billing marks, logging,
// image validation, and who may press the button (ai-background-access.ts).

import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiBackgroundShape, type AiBackgroundShape } from "@/lib/ai-background";
import { aiBackgroundAccess, assertSameSite, imageKey } from "./ai-background-access";
import { AiBackgroundError, backgroundProvider, DEFAULT_IMAGE_MODELS, imageModels, PLATE_IMAGE_MODELS, redactProviderText, REFERENCE_IMAGE_MODELS, testBaseUrl, type ProviderOptions } from "./ai-background-provider";
import { setStoresForTesting } from "./store";
import { createLocalDocumentStore } from "./store/local-docs";
import { createLocalFileStore } from "./store/local-files";
import { encodePng } from "./thumb";

const GEMINI_KEY = "AIzaTESTKEY-0123456789abcdef";
const OPENAI_KEY = "sk-test-SECRET-0123456789";
const PROMPT = "PROMPT-SENTINEL a 16:9 plate";
const png = (w: number, h: number) => encodePng(w, h, new Uint8Array(w * h * 3).fill(60));
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const LANDSCAPE = b64(png(1376, 768));
const STILL_JPG = readFileSync(path.join(process.cwd(), "fixtures/visuals/still.jpg"));
// a real WebP (64x64) with its VP8X canvas size set to 1024x1024: checked by size only, as WebP is
const WEBP_1024 = (() => {
  const b = Buffer.from(readFileSync(path.join(process.cwd(), "fixtures/visuals/cover.webp")));
  b.writeUIntLE(1023, 24, 3);
  b.writeUIntLE(1023, 27, 3);
  return b;
})();

const geminiImage = (data = LANDSCAPE) => Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data } }] }, finishReason: "STOP" }] });
const geminiError = (status: number, code: string, message: string, details: unknown[] = []) => Response.json({ error: { code: status, message, status: code, details } }, { status });
const openAiError = (status: number, error: Record<string, unknown>) => Response.json({ error: { message: "x", type: null, param: null, code: null, ...error } }, { status });

let logs: string[];
const noSleep: ProviderOptions = { sleep: async () => {} };

beforeEach(() => {
  logs = [];
  for (const level of ["error", "warn", "info", "log"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  setStoresForTesting(null);
  // no log line may ever carry a key or the prompt
  for (const line of logs) {
    expect(line).not.toContain(GEMINI_KEY);
    expect(line).not.toContain(OPENAI_KEY);
    expect(line).not.toContain("PROMPT-SENTINEL");
  }
});

function gemini(responses: Array<Response | (() => Response | Promise<Response>)>, env: Record<string, string> = {}, options: ProviderOptions = noSleep) {
  const queue = [...responses];
  const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => {
    const next = queue.shift();
    if (!next) throw new Error("unexpected request");
    return typeof next === "function" ? next() : next;
  });
  const provider = backgroundProvider({ GEMINI_API_KEY: GEMINI_KEY, ...env }, request, options)!;
  const body = (i: number) => JSON.parse(String(request.mock.calls[i][1].body));
  const url = (i: number) => request.mock.calls[i][0];
  return { provider, request, body, url };
}

function openai(responses: Response[], env: Record<string, string> = {}) {
  const queue = [...responses];
  const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => queue.shift() ?? Promise.reject(new Error("unexpected request")));
  const provider = backgroundProvider({ OPENAI_API_KEY: OPENAI_KEY, ...env }, request, noSleep)!;
  const body = (i: number) => JSON.parse(String(request.mock.calls[i][1].body));
  return { provider, request, body };
}

const generate = (provider: { generate: (r: { prompt: string; shape: AiBackgroundShape }) => Promise<unknown> }, shape: AiBackgroundShape = "landscape") => provider.generate({ prompt: PROMPT, shape });

async function failure(promise: Promise<unknown>): Promise<AiBackgroundError> {
  const err = await promise.then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(AiBackgroundError);
  return err as AiBackgroundError;
}

describe("AI background provider: requests", () => {
  it("asks Gemini's cheapest model first for one still in the output's shape, key in a header only", async () => {
    const { provider, request, body, url } = gemini([geminiImage()]);
    const image = await generate(provider);
    expect(image).toMatchObject({ width: 1376, height: 768, fileName: "stage.png", model: "gemini-3.1-flash-lite-image" });
    expect(url(0)).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite-image:generateContent");
    expect(url(0)).not.toContain(GEMINI_KEY);
    const init = request.mock.calls[0][1];
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe(GEMINI_KEY);
    expect(init.redirect).toBe("error");
    // the lite model has one size: no imageSize; thinking MINIMAL is documented for it; no sampling fields
    expect(body(0).generationConfig).toEqual({ responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "16:9" }, thinkingConfig: { thinkingLevel: "MINIMAL" } });
    expect(JSON.stringify(body(0))).not.toMatch(/maxOutputTokens|temperature|seed|topP|topK/);
    expect(logs.some((l) => /ai-background call provider=gemini model=gemini-3\.1-flash-lite-image status=200 result=image/.test(l))).toBe(true);
  });

  it("sends imageSize 1K to the sized models and the output's aspect for portrait and square", async () => {
    const portrait = gemini([geminiImage(b64(png(768, 1376)))], { GEMINI_IMAGE_MODEL: "gemini-nano-banana-2.1" });
    await expect(generate(portrait.provider, "portrait")).resolves.toMatchObject({ width: 768, height: 1376, model: "gemini-nano-banana-2.1" });
    expect(portrait.body(0).generationConfig.imageConfig).toEqual({ aspectRatio: "9:16", imageSize: "1K" });
    const square = gemini([geminiImage(b64(png(1024, 1024)))]);
    await generate(square.provider, "square");
    expect(square.body(0).generationConfig.imageConfig.aspectRatio).toBe("1:1");
    expect(aiBackgroundShape(32 / 9)).toBe("landscape");
    expect(aiBackgroundShape(9 / 16)).toBe("portrait");
    expect(aiBackgroundShape(4 / 3)).toBe("square");
  });

  it("takes the last non-thought image part when there are several", async () => {
    const other = b64(png(1344, 768));
    const { provider } = gemini([Response.json({ candidates: [{ content: { parts: [
      { thought: true, inlineData: { data: "dGhvdWdodA==" } },
      { text: "here you go" },
      { inlineData: { data: LANDSCAPE } },
      { inlineData: { data: other } },
    ] } }] })]);
    await expect(generate(provider)).resolves.toMatchObject({ width: 1344, height: 768 });
  });

  it("uses the OpenAI Images API with the output's size; gpt-image-2 is not sent background", async () => {
    const { provider, request, body } = openai([Response.json({ data: [{ b64_json: b64(STILL_JPG) }] })]);
    await expect(generate(provider)).resolves.toMatchObject({ width: 1280, height: 720, fileName: "stage.jpg", model: "gpt-image-2.5-flare" });
    expect(request.mock.calls[0][0]).toBe("https://api.openai.com/v1/images/generations");
    expect((request.mock.calls[0][1].headers as Record<string, string>).Authorization).toBe(`Bearer ${OPENAI_KEY}`);
    expect(body(0)).toEqual({ model: "gpt-image-2.5-flare", prompt: PROMPT, n: 1, size: "1536x864", quality: "low", output_format: "jpeg", background: "opaque" });
    const last = openai([Response.json({ data: [{ b64_json: b64(png(864, 1536)) }] })], { OPENAI_IMAGE_MODEL: "gpt-image-2" });
    await generate(last.provider, "portrait");
    expect(last.body(0)).toEqual({ model: "gpt-image-2", prompt: PROMPT, n: 1, size: "864x1536", quality: "low", output_format: "jpeg" });
  });

  it("takes a valid model override first and ignores an invalid one with a log line", () => {
    expect(imageModels("gemini", { GEMINI_IMAGE_MODEL: "gemini-3.1-flash-image" })).toEqual(["gemini-3.1-flash-image", "gemini-3.1-flash-lite-image", "gemini-nano-banana-2.1"]);
    expect(imageModels("openai", { OPENAI_IMAGE_MODEL: "../../evil?x=1" })).toEqual([...DEFAULT_IMAGE_MODELS.openai]);
    expect(logs.some((l) => /OPENAI_IMAGE_MODEL ignored/.test(l))).toBe(true);
    expect(logs.join("\n")).not.toContain("evil");
  });

  it("keeps each provider's defaults in one price tier, so a fallback hop never costs more", () => {
    // Gemini: $0.0336 per 1K still each; OpenAI at quality low: about $0.0036 per 1536x864 still each
    expect(DEFAULT_IMAGE_MODELS).toEqual({
      gemini: ["gemini-3.1-flash-lite-image", "gemini-nano-banana-2.1"],
      openai: ["gpt-image-2.5-flare", "gpt-image-2"],
    });
    // never the 2x / 4x models (3.1 Flash Image, 2.6 Flare), a pro tier or Sunburst
    expect([...DEFAULT_IMAGE_MODELS.gemini, ...DEFAULT_IMAGE_MODELS.openai].some((m) => /pro|sunburst|^gemini-3\.1-flash-image$|^gpt-image-2\.6-/.test(m))).toBe(false);
  });

  it("asks a 2.6 model named by the owner for complexity low, and drops it if the model refuses the field (unbilled)", async () => {
    const ok = openai([Response.json({ data: [{ b64_json: b64(STILL_JPG) }] })], { OPENAI_IMAGE_MODEL: "gpt-image-2.6-flare" });
    await expect(generate(ok.provider)).resolves.toMatchObject({ model: "gpt-image-2.6-flare" });
    expect(ok.body(0)).toMatchObject({ model: "gpt-image-2.6-flare", quality: "low", complexity: "low", background: "opaque" });
    const refused = openai([
      openAiError(400, { param: "complexity", code: "unknown_parameter", message: "Unknown parameter: 'complexity'." }),
      Response.json({ data: [{ b64_json: b64(STILL_JPG) }] }),
    ], { OPENAI_IMAGE_MODEL: "gpt-image-2.6-flare" });
    await expect(generate(refused.provider)).resolves.toMatchObject({ model: "gpt-image-2.6-flare" });
    expect(refused.body(1).complexity).toBeUndefined();
    expect(refused.body(1).model).toBe("gpt-image-2.6-flare");
    // the defaults are never sent the field
    const plain = openai([Response.json({ data: [{ b64_json: b64(STILL_JPG) }] })]);
    await generate(plain.provider);
    expect(plain.body(0).complexity).toBeUndefined();
  });

  it("accepts the e2e stub base URL only on loopback", async () => {
    expect(testBaseUrl({ AI_BACKGROUND_TEST_BASE_URL: "http://127.0.0.1:3456/" })).toBe("http://127.0.0.1:3456");
    expect(testBaseUrl({ AI_BACKGROUND_TEST_BASE_URL: "http://localhost:3456" })).toBe("http://localhost:3456");
    expect(testBaseUrl({ AI_BACKGROUND_TEST_BASE_URL: "http://[::1]:3456" })).toBe("http://[::1]:3456");
    expect(testBaseUrl({ AI_BACKGROUND_TEST_BASE_URL: "https://evil.example.com" })).toBeNull();
    expect(testBaseUrl({ AI_BACKGROUND_TEST_BASE_URL: "file:///etc/passwd" })).toBeNull();
    const { provider, url } = gemini([geminiImage()], { AI_BACKGROUND_TEST_BASE_URL: "http://127.0.0.1:3456" });
    await generate(provider);
    expect(url(0)).toBe("http://127.0.0.1:3456/v1beta/models/gemini-3.1-flash-lite-image:generateContent");
  });
});

describe("AI background provider: reference pictures (round 32)", () => {
  const REFS = [
    { mediaType: "image/jpeg", data: "REFERENCE-ONE-BASE64" },
    { mediaType: "image/webp", data: "REFERENCE-TWO-BASE64" },
  ];

  it("sends the text, then each picture as inline data, to the model that handles references", async () => {
    const { provider, body, url } = gemini([geminiImage()]);
    expect(provider.references).toBe(true);
    const image = await provider.generate({ prompt: PROMPT, shape: "landscape", references: REFS });
    expect(image.model).toBe("gemini-nano-banana-2.1");
    expect(url(0)).toContain("/v1beta/models/gemini-nano-banana-2.1:generateContent");
    expect(body(0).contents).toEqual([
      {
        parts: [
          { text: PROMPT },
          { inline_data: { mime_type: "image/jpeg", data: "REFERENCE-ONE-BASE64" } },
          { inline_data: { mime_type: "image/webp", data: "REFERENCE-TWO-BASE64" } },
        ],
      },
    ]);
    // the output is still one still in the output's shape, at the same price tier's size
    expect(body(0).generationConfig).toMatchObject({ responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "16:9", imageSize: "1K" } });
    // the log counts the pictures and never carries them
    expect(logs.some((l) => l.includes("result=image") && l.includes("references=2"))).toBe(true);
    for (const line of logs) expect(line).not.toContain("REFERENCE-");
  });

  it("round 36: a still that will be the main picture starts from Nano Banana 3, with the same-tier models as the fallback", async () => {
    expect(PLATE_IMAGE_MODELS).toEqual(["gemini-nano-banana-3", "gemini-nano-banana-2.1", "gemini-3.1-flash-lite-image"]);
    // nothing outside the cheap tier is ever added by the plate
    expect(PLATE_IMAGE_MODELS.slice(1).sort()).toEqual([...DEFAULT_IMAGE_MODELS.gemini].sort());
    expect(imageModels("gemini", {}, { plate: true })).toEqual([...PLATE_IMAGE_MODELS]);
    expect(imageModels("gemini", {}, { plate: true, references: true })).toEqual([...PLATE_IMAGE_MODELS]);
    expect(imageModels("gemini", { GEMINI_IMAGE_MODEL: "gemini-nano-banana-2.1" }, { plate: true })).toEqual(["gemini-nano-banana-2.1", "gemini-nano-banana-3", "gemini-3.1-flash-lite-image"]);
    // OpenAI has one order whatever the still is for
    expect(imageModels("openai", {}, { plate: true })).toEqual([...DEFAULT_IMAGE_MODELS.openai]);
    // the request: Nano Banana 3, the lowest thinking level (its thinking is billed), 1K, the same shape
    const first = gemini([geminiImage()]);
    const image = await first.provider.generate({ prompt: PROMPT, shape: "landscape", plate: true });
    expect(image.model).toBe("gemini-nano-banana-3");
    expect(first.url(0)).toContain("/v1beta/models/gemini-nano-banana-3:generateContent");
    expect(first.body(0).generationConfig).toMatchObject({ responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "16:9", imageSize: "1K" }, thinkingConfig: { thinkingLevel: "MINIMAL" } });
    expect(first.body(0).generationConfig.maxOutputTokens).toBeUndefined();
    // without the plate flag nothing changes for the texture
    const plain = gemini([geminiImage()]);
    expect((await plain.provider.generate({ prompt: PROMPT, shape: "landscape" })).model).toBe(DEFAULT_IMAGE_MODELS.gemini[0]);
    // a deployment whose key cannot reach it yet falls back without a billed call, pictures still attached
    const hop = gemini([geminiError(404, "NOT_FOUND", "models/gemini-nano-banana-3 is not found for API version v1beta"), geminiImage()]);
    const fallback = await hop.provider.generate({ prompt: PROMPT, shape: "landscape", references: REFS, plate: true });
    expect(fallback.model).toBe("gemini-nano-banana-2.1");
    expect(hop.body(1).contents[0].parts).toHaveLength(3);
  });

  it("keeps the reference models in the text-only models' price tier, and the Lite model as the fallback", async () => {
    expect(REFERENCE_IMAGE_MODELS).toEqual(["gemini-nano-banana-2.1", "gemini-3.1-flash-lite-image"]);
    expect([...REFERENCE_IMAGE_MODELS].sort()).toEqual([...DEFAULT_IMAGE_MODELS.gemini].sort());
    expect(imageModels("gemini", {}, { references: true })).toEqual([...REFERENCE_IMAGE_MODELS]);
    expect(imageModels("gemini", { GEMINI_IMAGE_MODEL: "gemini-nano-banana-3" }, { references: true })).toEqual(["gemini-nano-banana-3", ...REFERENCE_IMAGE_MODELS]);
    expect(imageModels("openai", {}, { references: true })).toEqual([...DEFAULT_IMAGE_MODELS.openai]);
    // a missing model: the next id still gets the pictures, and the hop is unbilled
    const { provider, body, url } = gemini([geminiError(404, "NOT_FOUND", "models/gemini-nano-banana-2.1 is not found"), geminiImage()]);
    const image = await provider.generate({ prompt: PROMPT, shape: "landscape", references: REFS });
    expect(image.model).toBe("gemini-3.1-flash-lite-image");
    expect(url(1)).toContain("gemini-3.1-flash-lite-image");
    expect(body(1).contents[0].parts).toHaveLength(3);
  });

  it("without pictures nothing changes: the cheapest model, a text part only", async () => {
    const { provider, body, url } = gemini([geminiImage(), geminiImage()]);
    await provider.generate({ prompt: PROMPT, shape: "landscape" });
    await provider.generate({ prompt: PROMPT, shape: "landscape", references: [] });
    for (const i of [0, 1]) {
      expect(url(i)).toContain("gemini-3.1-flash-lite-image");
      expect(body(i).contents).toEqual([{ parts: [{ text: PROMPT }] }]);
    }
  });

  it("OpenAI's request never carries pictures", async () => {
    const { provider, body } = openai([Response.json({ data: [{ b64_json: b64(STILL_JPG) }] })]);
    expect(provider.references).toBe(false);
    await provider.generate({ prompt: PROMPT, shape: "landscape", references: REFS }).catch(() => {});
    expect(JSON.stringify(body(0))).not.toContain("REFERENCE-");
    expect(body(0).model).toBe("gpt-image-2.5-flare");
  });
});

describe("AI background provider: model not found", () => {
  it("moves to the next model only on model-not-found, and every hop is unbilled", async () => {
    const { provider, url } = gemini([
      geminiError(404, "NOT_FOUND", "models/gemini-3.1-flash-lite-image is not found for API version v1beta"),
      geminiImage(),
    ]);
    await expect(generate(provider)).resolves.toMatchObject({ model: "gemini-nano-banana-2.1" });
    expect([url(0), url(1)].map((u) => u.split("/models/")[1])).toEqual([
      "gemini-3.1-flash-lite-image:generateContent",
      "gemini-nano-banana-2.1:generateContent",
    ]);
    expect(logs.filter((l) => /provider-error .*status=404 code=NOT_FOUND .*kind=model-not-found/.test(l))).toHaveLength(1);
  });

  it("an owner's override that does not exist falls back to the cheap defaults, never to a pricier model", async () => {
    const { provider, url } = gemini([geminiError(404, "NOT_FOUND", "models/gemini-9-image is not found"), geminiImage()], { GEMINI_IMAGE_MODEL: "gemini-9-image" });
    await expect(generate(provider)).resolves.toMatchObject({ model: "gemini-3.1-flash-lite-image" });
    expect(url(1)).toContain("/models/gemini-3.1-flash-lite-image:");
  });

  it("recognises OpenAI's model_not_found and a 400 about the model (\"no access\" included)", async () => {
    const { provider, body } = openai([
      openAiError(404, { code: "model_not_found", message: "The model `gpt-image-2.5-flare` does not exist or you do not have access to it." }),
      Response.json({ data: [{ b64_json: b64(STILL_JPG) }] }),
    ]);
    await expect(generate(provider)).resolves.toMatchObject({ model: "gpt-image-2" });
    expect(body(1)).toEqual({ model: "gpt-image-2", prompt: PROMPT, n: 1, size: "1536x864", quality: "low", output_format: "jpeg" });
    const four = openai([
      openAiError(400, { param: "model", code: "invalid_value", type: "image_generation_user_error", message: "The model 'gpt-image-2.5-flare' does not exist." }),
      openAiError(400, { param: "model", code: "invalid_value", type: "image_generation_user_error", message: "The model 'gpt-image-2' does not exist." }),
    ]);
    const err = await failure(generate(four.provider));
    expect(err).toMatchObject({ status: 502, billed: false });
    // the hop never reaches 2.6 Flare (about 4x the price at quality low)
    expect(four.request).toHaveBeenCalledTimes(2);
    expect([four.body(0).model, four.body(1).model]).toEqual(["gpt-image-2.5-flare", "gpt-image-2"]);
  });

  it("names every model id it tried when none exists", async () => {
    const { provider, request } = gemini([0, 1].map(() => geminiError(404, "NOT_FOUND", "not found")));
    const err = await failure(generate(provider));
    expect(err).toMatchObject({ status: 502, billed: false });
    for (const id of DEFAULT_IMAGE_MODELS.gemini) expect(err.message).toContain(id);
    expect(err.message).toContain("不計入");
    expect(request).toHaveBeenCalledTimes(2);
  });
});

describe("AI background provider: error mapping (status and body)", () => {
  const cases: Array<{ name: string; provider: "gemini" | "openai"; responses: Response[]; status: number; text: RegExp; requests: number }> = [
    { name: "Gemini invalid key (400 API_KEY_INVALID)", provider: "gemini", responses: [geminiError(400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key.", [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "API_KEY_INVALID" }])], status: 502, text: /金鑰無效/, requests: 1 },
    { name: "Gemini 401", provider: "gemini", responses: [new Response("unauthorized", { status: 401 })], status: 502, text: /金鑰無效/, requests: 1 },
    { name: "OpenAI 401 (text body echoing a masked key)", provider: "openai", responses: [new Response("Incorrect API key provided: sk-test-****6789.", { status: 401, headers: { "content-type": "text/plain" } })], status: 502, text: /OpenAI 金鑰無效/, requests: 1 },
    { name: "Gemini 403 permission", provider: "gemini", responses: [geminiError(403, "PERMISSION_DENIED", "Permission denied")], status: 502, text: /沒有使用生圖模型的權限/, requests: 1 },
    { name: "OpenAI 403 organisation verification", provider: "openai", responses: [openAiError(403, { message: "Your organization must be verified to use the model" })], status: 502, text: /組織驗證/, requests: 1 },
    { name: "Gemini 402 prepay credit used up", provider: "gemini", responses: [geminiError(402, "RESOURCE_EXHAUSTED", "Your prepayment credits are depleted.")], status: 502, text: /沒有生圖額度/, requests: 1 },
    { name: "Gemini 429 free tier limit 0 (no blind retry)", provider: "gemini", responses: [geminiError(429, "RESOURCE_EXHAUSTED", "Quota exceeded for metric: generate_content_free_tier_requests, limit: 0", [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier", quotaValue: "0" }] }])], status: 502, text: /沒有生圖額度/, requests: 1 },
    { name: "Gemini 400 FAILED_PRECONDITION (free tier unavailable)", provider: "gemini", responses: [geminiError(400, "FAILED_PRECONDITION", "Free tier is not available in your country. Please enable billing.")], status: 502, text: /沒有生圖額度/, requests: 1 },
    { name: "OpenAI 429 insufficient_quota", provider: "openai", responses: [openAiError(429, { code: "insufficient_quota", type: "insufficient_quota" })], status: 502, text: /沒有生圖額度/, requests: 1 },
    { name: "OpenAI 429 billing_hard_limit_reached", provider: "openai", responses: [openAiError(429, { code: "billing_hard_limit_reached" })], status: 502, text: /沒有生圖額度/, requests: 1 },
    { name: "OpenAI 400 moderation_blocked, stage not said", provider: "openai", responses: [openAiError(400, { code: "moderation_blocked", message: "Your request was rejected by the safety system." })], status: 422, text: /內容安全拒絕.*可以再試一次；如果還是被拒絕.*再按也不會成功/, requests: 1 },
    { name: "OpenAI 400 moderation_blocked at the input stage (the description): pressing again will not help", provider: "openai", responses: [openAiError(400, { code: "moderation_blocked", type: "image_generation_user_error", message: "Your request was rejected by the safety system.", moderation_details: { moderation_stage: "input", categories: ["violence"] } })], status: 422, text: /擋下了這首歌的文字描述.*再按一次會送出同樣的描述，結果也會一樣/, requests: 1 },
    { name: "OpenAI 400 moderation_blocked at the output stage (the image): another try may work", provider: "openai", responses: [openAiError(400, { code: "moderation_blocked", type: "image_generation_user_error", message: "Your request was rejected by the safety system.", moderation_details: { moderation_stage: "output", categories: ["sexual"] } })], status: 422, text: /擋下了生成的圖片.*每次生成的圖片都不一樣，可以再試一次/, requests: 1 },
    { name: "Gemini 400 other INVALID_ARGUMENT", provider: "gemini", responses: [geminiError(400, "INVALID_ARGUMENT", "Invalid value at 'generation_config.image_config.aspect_ratio'")], status: 502, text: /不接受這個請求格式/, requests: 1 },
    { name: "Gemini 429 rate limit, retried once after Retry-After 0", provider: "gemini", responses: [geminiError(429, "RESOURCE_EXHAUSTED", "Resource has been exhausted"), geminiError(429, "RESOURCE_EXHAUSTED", "Resource has been exhausted")], status: 429, text: /請求太多/, requests: 2 },
    { name: "Gemini 429 asking for 30 s: not retried", provider: "gemini", responses: [new Response(JSON.stringify({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "slow down" } }), { status: 429, headers: { "retry-after": "30" } })], status: 429, text: /請求太多/, requests: 1 },
    { name: "OpenAI 503 overloaded, retried once", provider: "openai", responses: [openAiError(503, { code: "server_is_overloaded" }), openAiError(503, { code: "server_is_overloaded" })], status: 503, text: /暫時忙碌或故障/, requests: 2 },
    { name: "Gemini 500: not retried", provider: "gemini", responses: [geminiError(500, "INTERNAL", "internal error")], status: 503, text: /暫時忙碌或故障/, requests: 1 },
  ];

  it.each(cases)("$name", async ({ provider: name, responses, status, text, requests }) => {
    const { provider, request } = name === "gemini" ? gemini(responses) : openai(responses);
    const err = await failure(generate(provider));
    expect(err.status).toBe(status);
    expect(err.message).toMatch(text);
    expect(err.message).toContain("這次不計入生成次數");
    expect(err.billed).toBe(false);
    expect(request).toHaveBeenCalledTimes(requests);
    const line = logs.find((l) => l.includes("provider-error"));
    expect(line).toMatch(new RegExp(`provider=${name} model=\\S+ status=\\d{3}`));
    expect(err.message).not.toContain(GEMINI_KEY);
    expect(err.message).not.toContain(OPENAI_KEY);
  });

  it("logs status, error code and a short redacted provider message", async () => {
    const leaky = `API key not valid: ${GEMINI_KEY} and sk-live-ABCDEF123456 ${"x".repeat(500)}`;
    const { provider } = gemini([geminiError(400, "INVALID_ARGUMENT", leaky, [{ reason: "API_KEY_INVALID" }])]);
    await failure(generate(provider));
    const line = logs.find((l) => l.includes("provider-error"))!;
    expect(line).toMatch(/status=400 code=INVALID_ARGUMENT reason=API_KEY_INVALID kind=key-invalid/);
    expect(line).toContain("sk-[redacted]");
    expect(line).not.toContain("sk-live-ABCDEF123456");
    const message = line.match(/message=("(?:[^"\\]|\\.)*")/)![1];
    expect(JSON.parse(message).length).toBeLessThanOrEqual(300);
    expect(redactProviderText("key AIzaSyA1234567890abcdef here")).toBe("key AIza[redacted] here");
  });

  it("retries a rate limit after the delay Gemini puts in its body, then succeeds", async () => {
    const sleep = vi.fn(async () => {});
    const { provider, request } = gemini([
      geminiError(429, "RESOURCE_EXHAUSTED", "busy", [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "1.5s" }]),
      geminiImage(),
    ], {}, { sleep });
    await expect(generate(provider)).resolves.toMatchObject({ width: 1376 });
    expect(sleep).toHaveBeenCalledWith(1500);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("retries once without the optional fields when Gemini rejects one of them (unbilled)", async () => {
    const { provider, body } = gemini([
      geminiError(400, "INVALID_ARGUMENT", "Invalid JSON payload received. Unknown name \"thinking_config\" at 'generation_config'"),
      geminiImage(),
    ], { GEMINI_IMAGE_MODEL: "gemini-nano-banana-2.1" });
    await expect(generate(provider)).resolves.toMatchObject({ model: "gemini-nano-banana-2.1" });
    expect(body(0).generationConfig).toMatchObject({ thinkingConfig: { thinkingLevel: "MINIMAL" }, imageConfig: { imageSize: "1K" } });
    expect(body(1).generationConfig).toEqual({ responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "16:9" } });
  });

  it("stops starting new attempts when the budget is spent", async () => {
    let clock = 0;
    const { provider, request } = gemini([
      () => {
        clock += 121_000;
        return geminiError(404, "NOT_FOUND", "gone");
      },
    ], {}, { sleep: async () => {}, now: () => clock });
    const err = await failure(generate(provider));
    expect(err.billed).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("AI background provider: billed outcomes", () => {
  it("a timeout is never retried and may be billed", async () => {
    const request = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_, reject) => {
      const keep = setTimeout(() => reject(new Error("timeout did not abort fetch")), 1000);
      init.signal?.addEventListener("abort", () => {
        clearTimeout(keep);
        reject(init.signal?.reason);
      }, { once: true });
    }));
    const err = await failure(backgroundProvider({ GEMINI_API_KEY: GEMINI_KEY }, request, { timeoutMs: 20 })!.generate({ prompt: PROMPT, shape: "landscape" }));
    expect(err).toMatchObject({ status: 504, billed: true });
    expect(err.message).toContain("已計入生成次數");
    expect(request).toHaveBeenCalledTimes(1);
    expect(logs.some((l) => /ai-background timeout provider=gemini .*counted=true/.test(l))).toBe(true);
  });

  it("a refused connection is unbilled; a connection dropped after sending is billed; neither logs the error text", async () => {
    const refused = vi.fn(async () => {
      throw new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED 10.1.2.3:443 secret-host"), { code: "ECONNREFUSED" }) });
    });
    const a = await failure(backgroundProvider({ GEMINI_API_KEY: GEMINI_KEY }, refused, noSleep)!.generate({ prompt: PROMPT, shape: "landscape" }));
    expect(a).toMatchObject({ status: 502, billed: false });
    expect(a.message).toMatch(/無法連線到 Google Gemini/);
    const dropped = vi.fn(async () => {
      throw new TypeError("fetch failed", { cause: Object.assign(new Error("other side closed secret-host"), { code: "UND_ERR_SOCKET" }) });
    });
    const b = await failure(backgroundProvider({ GEMINI_API_KEY: GEMINI_KEY }, dropped, noSleep)!.generate({ prompt: PROMPT, shape: "landscape" }));
    expect(b).toMatchObject({ status: 502, billed: true });
    expect(logs.join("\n")).not.toContain("secret-host");
    expect(logs.some((l) => /network provider=gemini .*error=TypeError code=ECONNREFUSED counted=false/.test(l))).toBe(true);
    expect(logs.some((l) => /code=UND_ERR_SOCKET counted=true/.test(l))).toBe(true);
  });

  it.each([
    ["IMAGE_SAFETY", { candidates: [{ finishReason: "IMAGE_SAFETY" }] }, /擋下了生成的圖片.*每次生成的圖片都不一樣，可以再試一次/, "IMAGE_SAFETY"],
    ["IMAGE_PROHIBITED_CONTENT", { candidates: [{ finishReason: "IMAGE_PROHIBITED_CONTENT", content: { parts: [] } }] }, /擋下了生成的圖片/, "IMAGE_PROHIBITED_CONTENT"],
    ["NO_IMAGE", { candidates: [{ finishReason: "NO_IMAGE", content: { parts: [] } }] }, /沒有回傳圖片/, "NO_IMAGE"],
    ["text only", { candidates: [{ finishReason: "STOP", content: { parts: [{ text: "I can't draw that" }] } }] }, /沒有回傳圖片/, "TEXT_ONLY"],
    ["no candidates", {}, /沒有回傳圖片/, "NO_CANDIDATES"],
  ])("Gemini 200 without an image (%s) is reported, logged and billed", async (_name, body, text, reason) => {
    const { provider, request } = gemini([Response.json(body)]);
    const err = await failure(generate(provider));
    expect(err.message).toMatch(text);
    expect(err).toMatchObject({ billed: true, status: 502 });
    expect(err.message).toContain("已計入生成次數");
    expect(request).toHaveBeenCalledTimes(1);
    expect(logs.some((l) => l.includes(`reason=${reason}`) && l.includes("status=200"))).toBe(true);
  });

  it.each([
    ["SAFETY", /內容安全審查擋下了這首歌的文字描述/],
    ["PROHIBITED_CONTENT", /內容安全審查擋下了這首歌的文字描述/],
    ["OTHER", /拒絕處理這首歌的文字描述/],
  ])("a prompt Gemini blocked (%s) generated nothing: not counted, and pressing again will not help", async (blockReason, text) => {
    const { provider, request } = gemini([Response.json({ promptFeedback: { blockReason } })]);
    const err = await failure(generate(provider));
    expect(err).toMatchObject({ billed: false, status: 422 });
    expect(err.message).toMatch(text);
    expect(err.message).toContain("再按一次會送出同樣的描述，結果也會一樣");
    expect(err.message).toContain("這次不計入生成次數");
    expect(err.message).not.toMatch(/可以再試|可以再按/);
    expect(request).toHaveBeenCalledTimes(1);
    expect(logs.some((l) => l.includes("result=prompt-blocked") && l.includes(`reason=${blockReason}`) && l.includes("counted=false"))).toBe(true);
  });

  it("an unreadable 2xx body is billed", async () => {
    const { provider } = openai([new Response("<html>oops</html>", { status: 200 })]);
    await expect(failure(generate(provider))).resolves.toMatchObject({ billed: true, status: 502 });
  });
});

describe("AI background provider: image validation", () => {
  const accepted: Array<[string, Uint8Array, AiBackgroundShape]> = [
    ["1376x768 (Gemini 1K 16:9)", png(1376, 768), "landscape"],
    ["1344x768", png(1344, 768), "landscape"],
    ["1536x864 (OpenAI)", png(1536, 864), "landscape"],
    ["1408x768 (3 % off 16:9)", png(1408, 768), "landscape"],
    ["2752x1536 (a 2K answer)", png(2752, 1536), "landscape"],
    ["768x1376 portrait", png(768, 1376), "portrait"],
    ["1280x720 JPEG", STILL_JPG, "landscape"],
    ["a 1024x1024 WebP for a square canvas", WEBP_1024, "square"],
  ];
  it.each(accepted)("accepts %s", async (_name, bytes, shape) => {
    const { provider } = gemini([geminiImage(b64(bytes))]);
    await expect(generate(provider, shape)).resolves.toMatchObject({ bytes: expect.any(Uint8Array) });
  });

  it("accepts an interlaced PNG (checked by size; the browser decodes it)", async () => {
    const interlaced = Buffer.from(png(1376, 768));
    interlaced[28] = 1;
    const { provider } = gemini([geminiImage(b64(interlaced))]);
    await expect(generate(provider)).resolves.toMatchObject({ width: 1376 });
  });

  const rejected: Array<[string, Uint8Array, AiBackgroundShape, string]> = [
    ["1024x1024 for a 16:9 canvas", png(1024, 1024), "landscape", "aspect"],
    ["1536x1024 (3:2, 16 % off)", png(1536, 1024), "landscape", "aspect"],
    ["1376x768 for a portrait canvas", png(1376, 768), "portrait", "aspect"],
    ["3200x1800 (over 2816)", png(3200, 1800), "landscape", "dimensions"],
    ["240x135 (under 256)", png(240, 135), "landscape", "dimensions"],
    ["a truncated PNG", png(1376, 768).subarray(0, 120), "landscape", "corrupt"],
  ];
  it.each(rejected)("rejects %s, billed, with the measured size in the log", async (_name, bytes, shape, reason) => {
    const { provider } = gemini([geminiImage(b64(bytes))]);
    const err = await failure(generate(provider, shape));
    expect(err).toMatchObject({ billed: true, status: 502 });
    expect(err.message).toMatch(/無法使用/);
    const line = logs.find((l) => l.includes("result=unusable"))!;
    expect(line).toContain(`reason=${reason}`);
    if (reason !== "corrupt") expect(line).toMatch(/format=png width=\d+ height=\d+/);
  });

  it("rejects what is not an image", async () => {
    const { provider } = gemini([geminiImage(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>").toString("base64"))]);
    await expect(failure(generate(provider))).resolves.toMatchObject({ billed: true });
  });
});

describe("AI background access", () => {
  it("is off without a key and makes no request", () => {
    expect(backgroundProvider({}, vi.fn())).toBeNull();
    expect(backgroundProvider({ GEMINI_API_KEY: "  ", OPENAI_API_KEY: "" }, vi.fn())).toBeNull();
    expect(aiBackgroundAccess({})).toEqual({ enabled: false, disabledReason: "no-key" });
  });

  it("prefers Gemini when both keys are set", () => {
    expect(imageKey({ GEMINI_API_KEY: GEMINI_KEY, OPENAI_API_KEY: OPENAI_KEY })?.name).toBe("gemini");
    expect(imageKey({ OPENAI_API_KEY: OPENAI_KEY })?.name).toBe("openai");
  });

  it("stays off on an open cloud deployment until LIVELYRICS_PASSWORD is set", () => {
    setStoresForTesting({ mode: "cloud", docs: createLocalDocumentStore(), files: createLocalFileStore() });
    expect(aiBackgroundAccess({ GEMINI_API_KEY: GEMINI_KEY })).toEqual({ enabled: false, disabledReason: "needs-password", provider: "gemini" });
    expect(aiBackgroundAccess({ GEMINI_API_KEY: GEMINI_KEY, LIVELYRICS_PASSWORD: "pw" })).toMatchObject({ enabled: true, provider: "gemini" });
    setStoresForTesting(null);
    vi.stubEnv("LIVELYRICS_STORAGE", "local");
    expect(aiBackgroundAccess({ GEMINI_API_KEY: GEMINI_KEY, VERCEL: "1", LIVELYRICS_STORAGE: "local" })).toMatchObject({ enabled: false, disabledReason: "needs-password" });
    expect(aiBackgroundAccess({ GEMINI_API_KEY: GEMINI_KEY, LIVELYRICS_STORAGE: "local" })).toMatchObject({ enabled: true });
  });

  it("reports a key with an invisible character as a key problem and never sends it", async () => {
    const bad = `${GEMINI_KEY}​`;
    vi.stubEnv("LIVELYRICS_STORAGE", "local");
    expect(aiBackgroundAccess({ GEMINI_API_KEY: bad, LIVELYRICS_STORAGE: "local" })).toMatchObject({ enabled: true, keyProblem: expect.stringContaining("看不見的字元") });
    const request = vi.fn();
    const err = await failure(backgroundProvider({ GEMINI_API_KEY: bad }, request)!.generate({ prompt: PROMPT, shape: "landscape" }));
    expect(err).toMatchObject({ status: 503, billed: false });
    expect(err.message).toContain("金鑰格式不正確");
    expect(request).not.toHaveBeenCalled();
    expect(imageKey({ OPENAI_API_KEY: "sk-abc\n def-0123456789" })?.wellFormed).toBe(false);
    expect(imageKey({ OPENAI_API_KEY: "sk-ａｂｃ0123456789" })?.wellFormed).toBe(false);
  });

  const site = (headers: Record<string, string>) => () => assertSameSite(new Request("http://internal:3000/api/projects/x/ai-backgrounds", { method: "POST", headers }));
  it.each([
    ["same-origin fetch", { "sec-fetch-site": "same-origin", origin: "https://anything.example" }],
    ["typed into the address bar (none)", { "sec-fetch-site": "none" }],
    ["a script without browser headers", {}],
    ["behind a chained proxy (x-forwarded-proto https,http)", { origin: "https://stage.example", host: "stage.example", "x-forwarded-proto": "https,http" }],
    ["TLS terminated in front of an http server", { origin: "https://stage.example", host: "stage.example" }],
    ["a forwarded host list", { origin: "https://stage.example", "x-forwarded-host": "stage.example, internal:3000", host: "internal:3000" }],
    ["a different port on the same host", { origin: "http://localhost:3354", host: "localhost:3000" }],
  ])("lets the operator through: %s", (_name, headers) => {
    expect(site(headers)).not.toThrow();
  });
  it.each([
    ["cross-site", { "sec-fetch-site": "cross-site", origin: "https://evil.example", host: "stage.example" }],
    ["another site's Origin", { origin: "https://evil.example", host: "stage.example" }],
    ["a sibling subdomain (same-site)", { "sec-fetch-site": "same-site", origin: "https://other.stage.example", host: "stage.example" }],
    ["a malformed Origin", { origin: "not a url", host: "stage.example" }],
  ])("refuses %s", (_name, headers) => {
    expect(site(headers)).toThrow(expect.objectContaining({ status: 403 }));
  });
});
