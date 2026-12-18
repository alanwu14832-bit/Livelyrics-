// AI 背景圖: one still from Google Gemini (preferred) or OpenAI, over plain fetch.
//
// Models: an override from GEMINI_IMAGE_MODEL / OPENAI_IMAGE_MODEL first (validated), then the
// defaults below. The next id is tried ONLY when the provider says the model does not exist (HTTP
// 404, Gemini NOT_FOUND, OpenAI model_not_found or a 400 about `model`); never on any other answer.
// Each provider's defaults cost the same per still, so a fallback hop never costs the owner more
// than the first id would have (a pricier model only ever answers when the owner names it).
//
// Billing: a non-2xx answer is never billed. Everything after a 2xx (no image in it, an unusable
// image) and anything uncertain (a timeout, a connection dropped after the request went out) may be
// billed, and the error says so (`billed`), so the job keeps the song's call counted. One 2xx is not
// counted: a prompt Gemini blocked before generating anything (promptFeedback.blockReason, no
// candidates, so no image or thinking tokens; at most the prompt's own input tokens).
//
// Refusals: a refused description (Gemini's prompt block, OpenAI's input-stage moderation) gets the
// same answer every time, because the prompt is built from the song's design and is the same on the
// next press; the owner is told that pressing again will not help. A refused image (the output
// stage) differs from run to run, so only that one invites another try.
//
// Errors: every failure becomes a Traditional Chinese message that tells the owner what to do
// (key, billing, permission, refused, model, rate limit, overload, timeout), and one log line with
// provider, model, status, error code and a short redacted provider message. Never logged: the key,
// the prompt, request headers, or a network error's own text.

import { z } from "zod";
import {
  AI_BACKGROUND_PROVIDER_LABEL,
  AI_BACKGROUND_SHAPES,
  MAX_AI_BACKGROUND_BYTES,
  type AiBackgroundProvider,
  type AiBackgroundShape,
} from "@/lib/ai-background";
import { aiBackgroundAccess, imageKey, keyFormatMessage } from "./ai-background-access";
import { sniffMedia } from "./asset-files";
import { HttpError } from "./http";
import { networkErrorText } from "./net-error";
import { decodeSample, imageSize } from "./research/image-decode";

type Environment = Readonly<Record<string, string | undefined>>;
type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/**
 * Default model order per provider, all in the cheapest price tier (the compositor keeps only the
 * still's tones, so the cheapest model is enough):
 * - Gemini: 3.1 Flash Lite Image and Nano Banana 2.1, each $0.0336 per 1K still (Gemini price list).
 *   3.1 Flash Image ($0.067, deprecated) and 3 Pro Image ($0.134) are left out.
 * - OpenAI: 2.5 Flare and gpt-image-2 at quality low, each about $0.0036 per 1536×864 still (OpenAI's
 *   own cost calculator; gpt-image-2 is deprecated and stops answering after 2027-02-10, then the
 *   list simply ends). 2.6 Flare (about 4×, complexity high by default) and the Sunburst models are
 *   left out.
 */
export const DEFAULT_IMAGE_MODELS: Readonly<Record<AiBackgroundProvider, readonly string[]>> = {
  gemini: ["gemini-3.1-flash-lite-image", "gemini-nano-banana-2.1"],
  openai: ["gpt-image-2.5-flare", "gpt-image-2"],
};
/**
 * Round 32, reference images (Gemini only): Nano Banana 2.1 first. Google's guide says the Lite model
 * is 「not optimized for multiple reference inputs」; it stays as the fallback because it still takes
 * them. Both are in the same price tier per still ($0.0336 at 1K); the reference pictures themselves
 * are billed as input tokens (2.1: $1.50 per million, a fraction of a cent for three pictures).
 */
export const REFERENCE_IMAGE_MODELS: readonly string[] = ["gemini-nano-banana-2.1", "gemini-3.1-flash-lite-image"];
/**
 * Round 36, the still as the main picture (Gemini only): Nano Banana 3 first. As a dim texture only the
 * still's tones survive, so the cheapest model was enough; as the main picture its drawing shows, and
 * Nano Banana 3 is Google's current image model (GA 2026-12-08, `gemini-nano-banana-3`). Same price per
 * 1K still as the others ($0.0336, Gemini price list); what differs is small per call: its input is
 * $1.50 per million tokens (the Lite model: $0.25) and its thinking is billed, so it is sent the
 * lowest level like the others. It takes reference pictures (up to 14). The other two stay as the
 * same-tier fallback.
 */
export const PLATE_IMAGE_MODELS: readonly string[] = ["gemini-nano-banana-3", "gemini-nano-banana-2.1", "gemini-3.1-flash-lite-image"];
const MODEL_ENV: Record<AiBackgroundProvider, string> = { gemini: "GEMINI_IMAGE_MODEL", openai: "OPENAI_IMAGE_MODEL" };
const MODEL_ID = /^[a-z0-9][a-z0-9.-]{2,63}$/;
/** Gemini ids documented to take generationConfig.thinkingConfig.thinkingLevel "MINIMAL". */
const GEMINI_MINIMAL_THINKING = new Set(["gemini-3.1-flash-lite-image", "gemini-nano-banana-2.1", "gemini-3.1-flash-image", "gemini-nano-banana-3"]);
/** Gemini ids with one size only (1K): imageSize is not sent. */
const GEMINI_SINGLE_SIZE = new Set(["gemini-3.1-flash-lite-image"]);
/** OpenAI ids not sent `background: "opaque"`. */
const OPENAI_NO_BACKGROUND = new Set(["gpt-image-2"]);
/** OpenAI ids (an override only) that take `complexity`, default high: sent "low", like `quality`, to keep the price down. */
const OPENAI_COMPLEXITY = /^gpt-image-2\.6-/;

const GEMINI_BASE = "https://generativelanguage.googleapis.com";
const OPENAI_BASE = "https://api.openai.com";

export const PROVIDER_TIMEOUT_MS: Readonly<Record<AiBackgroundProvider, number>> = { gemini: 60_000, openai: 100_000 };
/** Every attempt of one generation (fallback hops, one retry) fits in this; the route's maxDuration is 150 s. */
export const PROVIDER_BUDGET_MS = 125_000;
/** No new attempt starts with less time than this left. */
const MIN_ATTEMPT_MS = 5_000;
/** Hard cap on HTTP requests for one still (an override and 2 defaults × an optional-field retry, plus one rate-limit retry). */
const MAX_REQUESTS = 8;
/** A 429 / 503 is retried once, only when the provider asks for at most this wait (seconds). */
const MAX_RETRY_WAIT_S = 3;
const ERROR_BODY_BYTES = 4096;
const BASE64_BYTES = Math.ceil(MAX_AI_BACKGROUND_BYTES / 3) * 4;
const RESPONSE_BYTES = BASE64_BYTES + 64 * 1024;
/** What the renderer can use: it cover-crops, so only clearly broken sizes are refused. */
export const IMAGE_LIMITS = { minSide: 256, maxSide: 2816, ratioTolerance: 0.12 } as const;

/** A reference picture sent along with the prompt (round 32): its bytes as base64. */
export interface ReferenceImage {
  mediaType: string;
  data: string;
}

export interface GenerateRequest {
  prompt: string;
  shape: AiBackgroundShape;
  /** style references, in the order the prompt names them (only a provider with `references` is given any) */
  references?: readonly ReferenceImage[];
  /** round 36: the still will be the main picture; Gemini then starts from PLATE_IMAGE_MODELS */
  plate?: boolean;
}

export interface GeneratedImage {
  bytes: Uint8Array;
  fileName: string;
  width: number;
  height: number;
  /** the model id that answered */
  model: string;
}

export interface BackgroundProvider {
  readonly name: AiBackgroundProvider;
  /** this provider's request can carry reference pictures (Google Gemini) */
  readonly references?: boolean;
  generate(request: GenerateRequest): Promise<GeneratedImage>;
}

/**
 * A provider failure. `billed: false` only when the provider answered non-2xx, the request provably
 * never left, or Gemini blocked the prompt before generating anything.
 */
export class AiBackgroundError extends HttpError {
  readonly billed: boolean;
  readonly model?: string;
  constructor(status: number, message: string, billed: boolean, model?: string) {
    super(status, message);
    this.name = "AiBackgroundError";
    this.billed = billed;
    if (model) this.model = model;
  }
}

export interface ProviderOptions {
  /** per-request timeout (default: Gemini 60 s, OpenAI 100 s) */
  timeoutMs?: number;
  /** all attempts together (default PROVIDER_BUDGET_MS) */
  budgetMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

// ---------------------------------------------------------------------------
// configuration
// ---------------------------------------------------------------------------

const warned = new Set<string>();
function warnOnce(id: string, line: string): void {
  if (warned.has(id)) return;
  warned.add(id);
  console.warn(`[livelyrics] ai-background ${line}`);
}

/**
 * The model ids tried in order: a valid override first, then the defaults (no duplicates). With
 * reference pictures (Gemini) the defaults are REFERENCE_IMAGE_MODELS; for a still that will be the
 * main picture (Gemini) they are PLATE_IMAGE_MODELS, with or without references.
 */
export function imageModels(provider: AiBackgroundProvider, env: Environment = process.env, opts: { references?: boolean; plate?: boolean } = {}): string[] {
  const gem = provider === "gemini";
  const defaults = opts.plate && gem ? [...PLATE_IMAGE_MODELS] : opts.references && gem ? [...REFERENCE_IMAGE_MODELS] : [...DEFAULT_IMAGE_MODELS[provider]];
  const variable = MODEL_ENV[provider];
  const raw = env[variable]?.trim();
  if (!raw) return defaults;
  if (!MODEL_ID.test(raw)) {
    warnOnce(`model:${variable}:${raw.length}`, `config ${variable} ignored: not a model id (${raw.length} characters)`);
    return defaults;
  }
  return [raw, ...defaults.filter((m) => m !== raw)];
}

/** AI_BACKGROUND_TEST_BASE_URL (e2e stub): accepted only for http(s) on localhost / 127.0.0.1 / ::1. */
export function testBaseUrl(env: Environment = process.env): string | null {
  const raw = env.AI_BACKGROUND_TEST_BASE_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
    if ((url.protocol === "http:" || url.protocol === "https:") && loopback && !url.username && !url.password && !url.search && !url.hash) {
      return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
    }
  } catch {
    /* refused below */
  }
  warnOnce("test-base", "config AI_BACKGROUND_TEST_BASE_URL ignored: only http(s) on localhost, 127.0.0.1 or ::1");
  return null;
}

/** On when a key is configured and the deployment is not an open cloud one (see ai-background-access.ts). */
export function aiBackgroundEnabled(): boolean {
  return aiBackgroundAccess().enabled;
}

// ---------------------------------------------------------------------------
// logging (one line per provider failure and per billable call; never the key or the prompt)
// ---------------------------------------------------------------------------

export function redactProviderText(text: string, key?: string): string {
  let out = text;
  if (key && key.length >= 8) out = out.split(key).join("[key]");
  out = out.replace(/sk-[\w*.-]+/g, "sk-[redacted]").replace(/AIza[\w-]{10,}/g, "AIza[redacted]");
  return out.replace(/\s+/g, " ").trim().slice(0, 300);
}

export type LogValue = string | number | boolean | undefined;
export function logLine(level: "error" | "warn" | "info", event: string, fields: Record<string, LogValue>): void {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === "") continue;
    parts.push(`${k}=${typeof v === "string" && /[\s"=]/.test(v) ? JSON.stringify(v) : String(v)}`);
  }
  console[level](`[livelyrics] ai-background ${event} ${parts.join(" ")}`);
}

// ---------------------------------------------------------------------------
// reading responses (bounded)
// ---------------------------------------------------------------------------

export async function readBounded(response: Response, limit: number): Promise<{ bytes: Buffer; complete: boolean }> {
  if (!response.body) return { bytes: Buffer.alloc(0), complete: true };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let complete = true;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const room = limit - size;
      if (value.length > room) {
        if (room > 0) chunks.push(value.subarray(0, room));
        size = limit;
        complete = false;
        void reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      size += value.length;
    }
  } finally {
    reader.releaseLock();
  }
  return { bytes: Buffer.concat(chunks, size), complete };
}

export interface ProviderFailure {
  status: number;
  /** Gemini error.status (NOT_FOUND, INVALID_ARGUMENT…) or OpenAI error.code */
  code?: string;
  type?: string;
  param?: string;
  /** Gemini error.details[].reason */
  reasons: string[];
  /** OpenAI error.moderation_details.moderation_stage: "input" (the prompt), "output" (the image) or "unknown" */
  stage?: string;
  message: string;
  /** the bounded body as text (for matching when the JSON was cut off) */
  raw: string;
  /** seconds the provider asked to wait (Retry-After, or Gemini RetryInfo.retryDelay) */
  retryAfter?: number;
}

const errorBodySchema = z.object({
  error: z.object({
    message: z.string().optional(),
    status: z.string().optional(),
    code: z.union([z.string(), z.number()]).nullable().optional(),
    type: z.string().nullable().optional(),
    param: z.string().nullable().optional(),
    details: z.array(z.object({ "@type": z.string().optional(), reason: z.string().optional(), retryDelay: z.string().optional() }).passthrough()).optional(),
    moderation_details: z.object({ moderation_stage: z.string().optional() }).passthrough().nullable().optional(),
  }).passthrough(),
}).passthrough();

function retryAfterHeader(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value.trim());
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

export async function readFailure(response: Response): Promise<ProviderFailure> {
  let raw = "";
  try {
    raw = (await readBounded(response, ERROR_BODY_BYTES)).bytes.toString("utf8");
  } catch {
    /* an unreadable error body still has its status */
  }
  const failure: ProviderFailure = { status: response.status, reasons: [], message: raw, raw, retryAfter: retryAfterHeader(response.headers.get("retry-after")) };
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return failure;
  }
  const body = errorBodySchema.safeParse(parsed);
  if (!body.success) return failure;
  const e = body.data.error;
  if (e.message) failure.message = e.message;
  const code = e.status ?? (e.code != null && typeof e.code === "string" ? e.code : undefined);
  if (code) failure.code = code;
  if (e.type) failure.type = e.type;
  if (e.param) failure.param = e.param;
  if (e.moderation_details?.moderation_stage) failure.stage = e.moderation_details.moderation_stage;
  for (const d of e.details ?? []) {
    if (d.reason) failure.reasons.push(d.reason);
    const delay = d.retryDelay?.match(/^(\d+(?:\.\d+)?)s$/);
    if (delay && failure.retryAfter === undefined) failure.retryAfter = Number(delay[1]);
  }
  return failure;
}

// ---------------------------------------------------------------------------
// what a failure means, and what the owner reads
// ---------------------------------------------------------------------------

export type FailureKind =
  | "model-not-found"
  | "key-invalid"
  | "billing"
  | "permission"
  | "optional-field"
  /** the description itself was refused: the next press sends the same one */
  | "prompt-refused"
  /** the generated image was refused: another run differs */
  | "image-refused"
  /** refused, stage not said */
  | "refused"
  | "rate-limited"
  | "overloaded"
  | "bad-request";

const OPENAI_BILLING = new Set([
  "insufficient_quota",
  "credit_balance_exhausted",
  "organization_spend_limit_exceeded",
  "project_spend_limit_exceeded",
  "api_key_spend_limit_exceeded",
  "organization_usage_limit_exceeded",
  "billing_hard_limit_reached",
  "billing_not_active",
]);

export function classify(provider: AiBackgroundProvider, f: ProviderFailure, hasOptional: boolean): FailureKind {
  const gemini = provider === "gemini";
  if (f.status === 404 || f.code === "NOT_FOUND" || f.code === "model_not_found" || (!gemini && f.status === 400 && f.param === "model")) return "model-not-found";
  if (f.status === 401 || f.reasons.includes("API_KEY_INVALID") || f.code === "invalid_api_key" || (f.status === 400 && /API key not valid|API_KEY_INVALID/i.test(f.raw))) return "key-invalid";
  // image models have no free tier: a free-tier quota (often "limit: 0") means the project has no billing.
  // ("check your plan and billing details" is in every Gemini 429 text, so the word billing alone says nothing.)
  const freeTier = /free[_ -]?tier|limit: ?0\b|"quotaValue"\s*:\s*"0"|prepay|credits? (?:are |is )?(?:depleted|exhausted)/i.test(f.raw);
  if (
    f.status === 402 ||
    (f.code && OPENAI_BILLING.has(f.code)) ||
    f.type === "insufficient_quota" ||
    (gemini && f.status === 429 && freeTier) ||
    (gemini && f.code === "FAILED_PRECONDITION")
  ) return "billing";
  if (f.status === 403) return "permission";
  if (f.status === 400 && hasOptional) {
    if (gemini && (!f.code || f.code === "INVALID_ARGUMENT") && /thinking|image_?size/i.test(f.raw)) return "optional-field";
    if (!gemini && (f.param === "background" || f.param === "complexity")) return "optional-field";
  }
  if (f.code === "moderation_blocked" || f.code === "content_policy_violation" || (f.status === 400 && /moderation|content[_ ]policy|safety/i.test(f.message))) {
    return f.stage === "input" ? "prompt-refused" : f.stage === "output" ? "image-refused" : "refused";
  }
  if (f.status === 429) return "rate-limited";
  if (f.status >= 500 || f.status === 408) return "overloaded";
  return "bad-request";
}

const NOT_COUNTED = "這次不計入生成次數。";
const COUNTED = "這次已計入生成次數。";

/** The song's description was refused: pressing again sends the same one (the prompt only changes with the design). */
function promptRefusedMessage(label: string, safety: boolean): string {
  return `${label} ${safety ? "的內容安全審查擋下了" : "拒絕處理"}這首歌的文字描述（曲風、意象與配色），沒有產生圖片。再按一次會送出同樣的描述，結果也會一樣；要換描述，得先用「重新設計」換一個設計方向。${NOT_COUNTED}`;
}

/** The generated image was refused: each run gives a different image, so another try may work. */
function imageRefusedMessage(label: string, counted: boolean): string {
  return `${label} 的內容安全審查擋下了生成的圖片，沒有可用的圖片。每次生成的圖片都不一樣，可以再試一次。${counted ? COUNTED : NOT_COUNTED}`;
}

function failureMessage(kind: FailureKind, provider: AiBackgroundProvider, tried: readonly string[]): { status: number; message: string } {
  const label = AI_BACKGROUND_PROVIDER_LABEL[provider];
  switch (kind) {
    case "model-not-found":
      return { status: 502, message: `找不到可用的生圖模型（試過 ${tried.join("、")}），或這把金鑰無權使用這些模型。請管理者更新模型設定。${NOT_COUNTED}` };
    case "key-invalid":
      return { status: 502, message: `伺服器上的 ${label} 金鑰無效或已停用，請在部署設定重新貼上正確的金鑰。${NOT_COUNTED}` };
    case "billing":
      return { status: 502, message: `這把 ${label} 金鑰沒有生圖額度：生圖不含免費方案，或帳戶餘額、預付額度已用完。請到 ${label} 的帳務設定啟用付費或加值。${NOT_COUNTED}` };
    case "permission":
      return provider === "openai"
        ? { status: 502, message: `OpenAI 不讓這把金鑰使用生圖模型：可能要先完成組織驗證，或帳戶至少要儲值一次。請到 OpenAI 的帳戶設定確認。${NOT_COUNTED}` }
        : { status: 502, message: `這把 Google Gemini 金鑰沒有使用生圖模型的權限（專案可能沒有啟用這項服務，或金鑰設了限制），請檢查金鑰設定。${NOT_COUNTED}` };
    case "prompt-refused":
      return { status: 422, message: promptRefusedMessage(label, true) };
    case "image-refused":
      return { status: 422, message: imageRefusedMessage(label, false) };
    case "refused":
      return { status: 422, message: `${label} 基於內容安全拒絕了這次請求，沒有產生圖片。可以再試一次；如果還是被拒絕，就是這首歌的文字描述被擋下，再按也不會成功。${NOT_COUNTED}` };
    case "rate-limited":
      return { status: 429, message: `${label} 目前的請求太多（用量限制），請過一分鐘再試。${NOT_COUNTED}` };
    case "overloaded":
      return { status: 503, message: `${label} 暫時忙碌或故障，請稍後再試。${NOT_COUNTED}` };
    case "optional-field":
    case "bad-request":
      return { status: 502, message: `目前的生圖模型不接受這個請求格式，請管理者查看伺服器紀錄。${NOT_COUNTED}` };
  }
}

export const CONNECT_CODES = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENETDOWN",
  "UND_ERR_CONNECT_TIMEOUT",
  "CERT_HAS_EXPIRED",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "ERR_TLS_CERT_ALTNAME_INVALID",
]);

export function causeCode(err: unknown): string | undefined {
  let e: unknown = err;
  for (let i = 0; i < 4 && e && typeof e === "object"; i++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[A-Z0-9_]{2,40}$/.test(code)) return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// decoding the still
// ---------------------------------------------------------------------------

type Decoded = { ok: true; bytes: Buffer; fileName: string; width: number; height: number } | { ok: false; reason: string; format?: string; width?: number; height?: number };

function decodeImage(data: string, shape: AiBackgroundShape): Decoded {
  const text = data.replace(/\s+/g, "");
  if (!text || text.length > BASE64_BYTES || /[^A-Za-z0-9+/=]/.test(text)) return { ok: false, reason: "base64" };
  const padded = text.length % 4 ? text + "=".repeat(4 - (text.length % 4)) : text;
  const bytes = Buffer.from(padded, "base64");
  if (!bytes.length || bytes.length > MAX_AI_BACKGROUND_BYTES || bytes.toString("base64") !== padded) return { ok: false, reason: "base64" };
  const sniff = sniffMedia(bytes.subarray(0, 64));
  const family = sniff.kind === "media" ? sniff.family : null;
  if (family !== "png" && family !== "jpeg" && family !== "webp") return { ok: false, reason: "format", format: family ?? sniff.kind };
  const size = imageSize(bytes, family);
  if (!size) return { ok: false, reason: "size-unreadable", format: family };
  const { width, height } = size;
  const ratio = width / height / AI_BACKGROUND_SHAPES[shape].ratio;
  if (Math.min(width, height) < IMAGE_LIMITS.minSide || Math.max(width, height) > IMAGE_LIMITS.maxSide) return { ok: false, reason: "dimensions", format: family, width, height };
  if (Math.abs(ratio - 1) > IMAGE_LIMITS.ratioTolerance) return { ok: false, reason: "aspect", format: family, width, height };
  // integrity: decode a sample where the in-repo decoder can (WebP and interlaced PNG are checked by size only)
  const interlacedPng = family === "png" && bytes[28] === 1;
  if (family !== "webp" && !interlacedPng && !decodeSample(bytes, family)) return { ok: false, reason: "corrupt", format: family, width, height };
  return { ok: true, bytes, fileName: `stage.${family === "jpeg" ? "jpg" : family}`, width, height };
}

const geminiSchema = z.object({
  promptFeedback: z.object({ blockReason: z.string().optional() }).passthrough().optional(),
  candidates: z.array(z.object({
    finishReason: z.string().optional(),
    content: z.object({
      parts: z.array(z.object({
        thought: z.boolean().optional(),
        inlineData: z.object({ data: z.string() }).passthrough().optional(),
      }).passthrough()).optional(),
    }).passthrough().optional(),
  }).passthrough()).optional(),
}).passthrough();
const openAiSchema = z.object({ data: z.array(z.object({ b64_json: z.string().optional() }).passthrough()).optional() }).passthrough();

const SAFETY_REASONS = new Set(["SAFETY", "IMAGE_SAFETY", "PROHIBITED_CONTENT", "IMAGE_PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION", "IMAGE_RECITATION", "OTHER_SAFETY"]);

// ---------------------------------------------------------------------------
// the provider
// ---------------------------------------------------------------------------

export function backgroundProvider(env: Environment = process.env, request: FetchLike = fetch, options: ProviderOptions = {}): BackgroundProvider | null {
  const config = imageKey(env);
  if (!config) return null;
  const { name, key, wellFormed } = config;
  const gemini = name === "gemini";
  const label = AI_BACKGROUND_PROVIDER_LABEL[name];
  const models = imageModels(name, env);
  const referenceModels = imageModels(name, env, { references: true });
  const plateModels = imageModels(name, env, { plate: true });
  const base = testBaseUrl(env) ?? (gemini ? GEMINI_BASE : OPENAI_BASE);
  const timeoutMs = options.timeoutMs ?? PROVIDER_TIMEOUT_MS[name];
  const budgetMs = options.budgetMs ?? PROVIDER_BUDGET_MS;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;

  const urlFor = (model: string) => (gemini ? `${base}/v1beta/models/${model}:generateContent` : `${base}/v1/images/generations`);
  const optionalFields = (model: string) =>
    gemini ? !GEMINI_SINGLE_SIZE.has(model) || GEMINI_MINIMAL_THINKING.has(model) : !OPENAI_NO_BACKGROUND.has(model) || OPENAI_COMPLEXITY.test(model);

  function bodyFor(model: string, prompt: string, shape: AiBackgroundShape, optional: boolean, references: readonly ReferenceImage[] = []): string {
    const spec = AI_BACKGROUND_SHAPES[shape];
    if (gemini) {
      // the text, then the pictures it speaks of, spelled as in Google's generateContent REST example
      const parts: Array<Record<string, unknown>> = [{ text: prompt }];
      for (const r of references) parts.push({ inline_data: { mime_type: r.mediaType, data: r.data } });
      const imageConfig: Record<string, string> = { aspectRatio: spec.gemini };
      if (optional && !GEMINI_SINGLE_SIZE.has(model)) imageConfig.imageSize = "1K";
      const generationConfig: Record<string, unknown> = { responseModalities: ["IMAGE"], imageConfig };
      if (optional && GEMINI_MINIMAL_THINKING.has(model)) generationConfig.thinkingConfig = { thinkingLevel: "MINIMAL" };
      return JSON.stringify({ contents: [{ parts }], generationConfig });
    }
    return JSON.stringify({
      model,
      prompt,
      n: 1,
      size: spec.openai,
      quality: "low",
      output_format: "jpeg",
      ...(optional && !OPENAI_NO_BACKGROUND.has(model) ? { background: "opaque" } : {}),
      ...(optional && OPENAI_COMPLEXITY.test(model) ? { complexity: "low" } : {}),
    });
  }

  const headers: Record<string, string> = { "content-type": "application/json" };
  if (gemini) headers["x-goog-api-key"] = key;
  else headers.Authorization = `Bearer ${key}`;

  /** After a 2xx: the provider has billed; any problem from here on keeps the call counted. */
  async function readImage(response: Response, model: string, shape: AiBackgroundShape, signal: AbortSignal, seconds: number, references = 0): Promise<GeneratedImage> {
    const billedError = (status: number, message: string, result: string, detail: Record<string, LogValue> = {}) => {
      logLine("warn", "call", { provider: name, model, status: response.status, result, ...detail });
      return new AiBackgroundError(status, message, true, model);
    };
    let body: unknown;
    try {
      if (Number(response.headers.get("content-length")) > RESPONSE_BYTES) throw new Error("too large");
      const { bytes, complete } = await readBounded(response, RESPONSE_BYTES);
      if (!complete) throw new Error("too large");
      body = JSON.parse(bytes.toString("utf8"));
    } catch {
      if (signal.aborted) throw billedError(504, `${label} 在 ${seconds} 秒內沒有傳完圖片，已停止等待。供應商可能仍會收費，${COUNTED}`, "timeout");
      throw billedError(502, `${label} 回傳的資料無法解讀，沒有可用的圖片。${COUNTED}`, "unreadable");
    }
    let data: string | undefined;
    let reason: string | undefined;
    let promptBlock: string | undefined;
    if (gemini) {
      const parsed = geminiSchema.safeParse(body);
      if (!parsed.success) throw billedError(502, `${label} 回傳的資料無法解讀，沒有可用的圖片。${COUNTED}`, "unreadable");
      const parts = (parsed.data.candidates ?? []).flatMap((c) => c.content?.parts ?? []).filter((p) => !p.thought && p.inlineData?.data);
      data = parts.at(-1)?.inlineData?.data;
      promptBlock = parsed.data.promptFeedback?.blockReason || undefined;
      reason = promptBlock ?? parsed.data.candidates?.map((c) => c.finishReason).find((r) => r && r !== "STOP") ?? (parsed.data.candidates?.length ? "TEXT_ONLY" : "NO_CANDIDATES");
    } else {
      const parsed = openAiSchema.safeParse(body);
      if (!parsed.success) throw billedError(502, `${label} 回傳的資料無法解讀，沒有可用的圖片。${COUNTED}`, "unreadable");
      data = (parsed.data.data ?? []).map((d) => d.b64_json).filter(Boolean).at(-1);
      reason = "NO_IMAGE";
    }
    if (!data) {
      if (promptBlock) {
        // the prompt was blocked before anything was generated (no candidates): not a call the ceiling counts
        logLine("warn", "call", { provider: name, model, status: response.status, result: "prompt-blocked", reason: promptBlock, counted: false });
        throw new AiBackgroundError(422, promptRefusedMessage(label, SAFETY_REASONS.has(promptBlock)), false, model);
      }
      if (reason && SAFETY_REASONS.has(reason)) throw billedError(502, imageRefusedMessage(label, true), "refused", { reason });
      throw billedError(502, `${label} 這次沒有回傳圖片。${COUNTED}可以再試一次。`, "no-image", { reason });
    }
    const decoded = decodeImage(data, shape);
    if (!decoded.ok) {
      throw billedError(502, `${label} 回傳的圖片無法使用（尺寸或格式不符）。${COUNTED}`, "unusable", {
        reason: decoded.reason,
        format: decoded.format,
        width: decoded.width,
        height: decoded.height,
        wanted: AI_BACKGROUND_SHAPES[shape].gemini,
      });
    }
    logLine("info", "call", { provider: name, model, status: response.status, result: "image", format: decoded.fileName.split(".")[1], width: decoded.width, height: decoded.height, references: references || undefined });
    return { bytes: decoded.bytes, fileName: decoded.fileName, width: decoded.width, height: decoded.height, model };
  }

  function transportError(err: unknown, signal: AbortSignal, model: string, seconds: number): AiBackgroundError {
    const errName = err instanceof Error ? err.name : typeof err;
    const code = causeCode(err);
    if (signal.aborted || errName === "TimeoutError" || errName === "AbortError") {
      logLine("error", "timeout", { provider: name, model, seconds, counted: true });
      return new AiBackgroundError(504, `${label} 在 ${seconds} 秒內沒有回應，已停止等待。供應商可能仍會收費，所以${COUNTED}`, true, model);
    }
    const before = !!code && CONNECT_CODES.has(code);
    logLine("error", "network", { provider: name, model, error: errName, code, counted: !before });
    const why = networkErrorText(err);
    return before
      ? new AiBackgroundError(502, `無法連線到 ${label}（${why}），請稍後再試。${NOT_COUNTED}`, false, model)
      : new AiBackgroundError(502, `和 ${label} 的連線中斷（${why}）。供應商可能已收到請求，所以${COUNTED}`, true, model);
  }

  return {
    name,
    references: gemini,
    async generate({ prompt, shape, references: given, plate }) {
      // only Gemini's request carries pictures; they pick the model order too
      const references = gemini ? (given ?? []) : [];
      if (!wellFormed) {
        logLine("error", "config", { provider: name, problem: "key-format" });
        throw new AiBackgroundError(503, keyFormatMessage(name), false);
      }
      const started = now();
      const tried: string[] = [];
      let requests = 0;
      let retried = false;
      let last: AiBackgroundError | null = null;
      for (const model of plate && gemini ? plateModels : references.length ? referenceModels : models) {
        tried.push(model);
        let optional = optionalFields(model);
        for (;;) {
          const remaining = budgetMs - (now() - started);
          if (requests >= MAX_REQUESTS || (requests > 0 && remaining < MIN_ATTEMPT_MS)) {
            throw last ?? new AiBackgroundError(503, failureMessage("overloaded", name, tried).message, false, model);
          }
          requests++;
          const attemptMs = Math.max(1, Math.min(timeoutMs, remaining));
          const seconds = Math.round(attemptMs / 1000);
          const signal = AbortSignal.timeout(attemptMs);
          let response: Response;
          try {
            response = await request(urlFor(model), { method: "POST", headers, body: bodyFor(model, prompt, shape, optional, references), signal, redirect: "error", cache: "no-store" });
          } catch (err) {
            throw transportError(err, signal, model, seconds);
          }
          if (response.ok) return readImage(response, model, shape, signal, seconds, references.length);

          const failure = await readFailure(response);
          const kind = classify(name, failure, optional);
          logLine("error", "provider-error", {
            provider: name,
            model,
            status: failure.status,
            code: failure.code ?? failure.type,
            reason: failure.reasons[0] ?? failure.param ?? undefined,
            stage: failure.stage,
            kind,
            message: redactProviderText(failure.message, key),
          });
          const { status, message } = failureMessage(kind, name, tried);
          last = new AiBackgroundError(status, message, false, model);
          if (kind === "model-not-found") break; // the next model id
          if (kind === "optional-field") {
            optional = false;
            continue;
          }
          const retryable = kind === "rate-limited" || (kind === "overloaded" && failure.status === 503);
          const wait = failure.retryAfter ?? 1;
          if (retryable && !retried && wait <= MAX_RETRY_WAIT_S) {
            retried = true;
            await sleep(wait * 1000);
            continue;
          }
          throw last;
        }
      }
      throw new AiBackgroundError(502, failureMessage("model-not-found", name, tried).message, false, tried.at(-1));
    },
  };
}
