// AI 背景圖's motion clip (round 33): one short video made from a generated still, by Google's
// Gemini Omni through the Interactions API, over plain fetch.
//
//   POST /v1beta/interactions   { model, input: [image, (image,) text], generation_config.
//                                 video_config.task "image_to_video", response_format { type "video",
//                                 aspect_ratio, resolution, duration }, background: true }
//   GET  /v1beta/interactions/{id}   until `status` is completed / failed / cancelled / incomplete
//
// A clip takes longer to make than a request may run here (a route has 300 s), so the generation is
// started in the background and fetched by a later request (`check`). Google documents background
// execution for 「standard Gemini models」 without naming the video model: when the API refuses the
// field, the same request is sent again without it and waited for inside this request (`start` then
// answers `done`). Both paths end in the same place.
//
// Round 37, a seamless loop: with `loop` the still is sent twice. Google's reference says of
// `image_to_video`: 「The first image defines the starting frame, and the optional second image defines
// the ending frame」 (3 to 10 seconds), and its own Omni skill passes the same image twice for a loop
// with the sentence LOOP_SENTENCE in the prompt. There is no field that marks the roles: the order
// does. A model that answers such a request with a 400 is asked once more with the single first
// frame (a 4xx is not billed), and the clip is then an open-ended one as in round 33; `loop` in the
// answer says which was made.
//
// Billing: video is billed by its output, so a call that produced none (a non-2xx answer, a failed,
// cancelled or blocked interaction) is not counted; a completed interaction whose clip cannot be used,
// and anything uncertain (a timeout, a connection dropped after the request went out), is.
//
// Never logged: the key, the prompt, the picture, the clip.

import { z } from "zod";
import { AI_BACKGROUND_PROVIDER_LABEL, AI_MOTION_SECONDS, MAX_AI_MOTION_BYTES } from "@/lib/ai-background";
import { imageKey, keyFormatMessage } from "./ai-background-access";
import { AiBackgroundError, causeCode, classify, CONNECT_CODES, logLine, readBounded, readFailure, redactProviderText, testBaseUrl, type LogValue } from "./ai-background-provider";
import { sniffMedia } from "./asset-files";
import { clipInfo } from "./clip-info";
import { networkErrorText } from "./net-error";

type Environment = Readonly<Record<string, string | undefined>>;
type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** The video model (the only one Google lists); GEMINI_VIDEO_MODEL names another to try first. */
export const DEFAULT_MOTION_MODELS: readonly string[] = ["gemini-omni-1.2-flash"];
const MODEL_ID = /^[a-z0-9][a-z0-9.-]{2,63}$/;
/** 720p is the model's default; AI_MOTION_RESOLUTION=360p asks for the cheaper size (about a third of the price). */
export const MOTION_RESOLUTIONS = ["360p", "720p"] as const;
export type MotionResolution = (typeof MOTION_RESOLUTIONS)[number];
export const DEFAULT_MOTION_RESOLUTION: MotionResolution = "720p";

const GEMINI_BASE = "https://generativelanguage.googleapis.com";
const LABEL = AI_BACKGROUND_PROVIDER_LABEL.gemini;
/** Starting in the background answers at once; a start that has to wait for the clip gets the whole budget. */
export const MOTION_START_TIMEOUT_MS = 60_000;
export const MOTION_WAIT_BUDGET_MS = 240_000;
export const MOTION_CHECK_TIMEOUT_MS = 60_000;
/** A clip as base64 inside JSON, with room for the rest of the answer. */
const RESPONSE_BYTES = Math.ceil(MAX_AI_MOTION_BYTES / 3) * 4 + 256 * 1024;

const NOT_COUNTED = "這次不計入生成次數。";
const COUNTED = "這次已計入生成次數。";

export type MotionShape = "landscape" | "portrait";
const ASPECT: Record<MotionShape, string> = { landscape: "16:9", portrait: "9:16" };

export interface MotionRequest {
  prompt: string;
  shape: MotionShape;
  /** the still the clip starts from */
  image: { mediaType: string; data: string };
  /** round 37: also give the still as the last frame, so the clip comes back to it (a seamless loop) */
  loop?: boolean;
}

/** What Google's own Omni skill adds to the prompt when the same image is both ends of the clip. */
export const LOOP_SENTENCE = "Use this image as both the starting frame and the final frame.";

export interface GeneratedClip {
  bytes: Uint8Array;
  /** "motion.mp4" / "motion.webm": the container the bytes really are */
  fileName: string;
  width: number;
  height: number;
  /** seconds */
  duration: number;
  model: string;
}

/** `loop`: the request that was accepted carried the still as the last frame too. */
export type MotionStart = { kind: "pending"; interaction: string; model: string; loop: boolean } | { kind: "done"; clip: GeneratedClip; loop: boolean };
export type MotionCheck =
  | { kind: "pending" }
  | { kind: "done"; clip: GeneratedClip }
  /** the interaction ended without a usable clip; `billed` says whether the call stays counted */
  | { kind: "failed"; status: number; message: string; billed: boolean };

/** The provider could not be asked right now (a timeout, 429, 5xx): the generation itself may be fine, ask again. */
export class MotionRetryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MotionRetryError";
  }
}

export interface MotionProvider {
  readonly name: "gemini";
  start(request: MotionRequest): Promise<MotionStart>;
  check(interaction: string, model: string, shape: MotionShape): Promise<MotionCheck>;
}

export interface MotionProviderOptions {
  startTimeoutMs?: number;
  waitBudgetMs?: number;
  checkTimeoutMs?: number;
}

const warned = new Set<string>();
function warnOnce(id: string, line: string): void {
  if (warned.has(id)) return;
  warned.add(id);
  console.warn(`[livelyrics] ai-motion ${line}`);
}

export function motionModels(env: Environment = process.env): string[] {
  const raw = env.GEMINI_VIDEO_MODEL?.trim();
  if (!raw) return [...DEFAULT_MOTION_MODELS];
  if (!MODEL_ID.test(raw)) {
    warnOnce(`model:${raw.length}`, `config GEMINI_VIDEO_MODEL ignored: not a model id (${raw.length} characters)`);
    return [...DEFAULT_MOTION_MODELS];
  }
  return [raw, ...DEFAULT_MOTION_MODELS.filter((m) => m !== raw)];
}

export function motionResolution(env: Environment = process.env): MotionResolution {
  const raw = env.AI_MOTION_RESOLUTION?.trim().toLowerCase();
  if (!raw) return DEFAULT_MOTION_RESOLUTION;
  if ((MOTION_RESOLUTIONS as readonly string[]).includes(raw)) return raw as MotionResolution;
  warnOnce(`resolution:${raw.length}`, `config AI_MOTION_RESOLUTION ignored: use 360p or 720p`);
  return DEFAULT_MOTION_RESOLUTION;
}

// ---------------------------------------------------------------------------
// the interaction resource (read leniently: only what is needed)
// ---------------------------------------------------------------------------

const contentItem = z.object({ type: z.string().optional(), mime_type: z.string().optional(), data: z.string().optional(), uri: z.string().optional() }).passthrough();
const interactionSchema = z
  .object({
    id: z.string().optional(),
    status: z.string().optional(),
    steps: z.array(z.object({ type: z.string().optional(), content: z.array(contentItem).optional() }).passthrough()).optional(),
    // the first shape of the API listed results under `outputs`
    outputs: z.array(contentItem).optional(),
    errors: z.array(z.object({ code: z.union([z.string(), z.number()]).optional(), message: z.string().optional() }).passthrough()).optional(),
    error: z.object({ code: z.union([z.string(), z.number()]).optional(), message: z.string().optional() }).passthrough().optional(),
    usage: z.object({ total_tokens: z.number().optional(), total_output_tokens: z.number().optional() }).passthrough().optional(),
  })
  .passthrough();
type Interaction = z.infer<typeof interactionSchema>;

/** Still running: asked again later. Everything else that is not "completed" ended without a result. */
const RUNNING = new Set(["in_progress", "requires_action", "requires_continuation", "queued", "pending"]);

function videoOf(i: Interaction): { data?: string; uri?: string } | null {
  const items = [...(i.steps ?? []).filter((s) => !s.type || s.type === "model_output").flatMap((s) => s.content ?? []), ...(i.outputs ?? [])];
  const video = items.filter((c) => c.type === "video" && (c.data || c.uri)).at(-1);
  return video ? { data: video.data, uri: video.uri } : null;
}

const SAFETY = /safety|blocked|prohibited|policy|violat|moderation|recitation/i;
function errorText(i: Interaction): string {
  const list = [...(i.errors ?? []), ...(i.error ? [i.error] : [])];
  return list.map((e) => `${e.code ?? ""} ${e.message ?? ""}`.trim()).filter(Boolean).join("; ");
}

/** What the owner reads when the interaction ended without a clip. */
function endedMessage(status: string, detail: string): string {
  if (SAFETY.test(detail)) return `${LABEL} 的內容安全審查擋下了這次生成，沒有產生影片。${NOT_COUNTED}`;
  if (/RESOURCE_EXHAUSTED|quota|rate/i.test(detail)) return `${LABEL} 的用量已達上限，這次沒有產生影片，請稍後再試。${NOT_COUNTED}`;
  if (status === "cancelled") return `這次生成在 ${LABEL} 那邊被取消了，沒有產生影片。${NOT_COUNTED}`;
  return `${LABEL} 這次沒有完成影片的生成，請稍後再試。${NOT_COUNTED}`;
}

function startFailure(kind: ReturnType<typeof classify>, tried: readonly string[]): { status: number; message: string } {
  switch (kind) {
    case "model-not-found":
      return { status: 502, message: `找不到可用的影片模型（試過 ${tried.join("、")}），或這把金鑰無權使用。請管理者更新模型設定。${NOT_COUNTED}` };
    case "key-invalid":
      return { status: 502, message: `伺服器上的 ${LABEL} 金鑰無效或已停用，請在部署設定重新貼上正確的金鑰。${NOT_COUNTED}` };
    case "billing":
      return { status: 502, message: `這把 ${LABEL} 金鑰沒有影片生成的額度：影片生成不含免費方案，或帳戶餘額已用完。請到 ${LABEL} 的帳務設定啟用付費或加值。${NOT_COUNTED}` };
    case "permission":
      return { status: 502, message: `這把 ${LABEL} 金鑰沒有使用影片模型的權限（專案可能沒有啟用這項服務，或金鑰設了限制），請檢查金鑰設定。${NOT_COUNTED}` };
    case "prompt-refused":
    case "image-refused":
    case "refused":
      return { status: 422, message: `${LABEL} 的內容安全審查擋下了這次生成，沒有產生影片。${NOT_COUNTED}` };
    case "rate-limited":
      return { status: 429, message: `${LABEL} 目前的請求太多（用量限制），請過一分鐘再試。${NOT_COUNTED}` };
    case "overloaded":
      return { status: 503, message: `${LABEL} 暫時忙碌或故障，請稍後再試。${NOT_COUNTED}` };
    case "optional-field":
    case "bad-request":
      return { status: 502, message: `目前的影片模型不接受這個請求格式，請管理者查看伺服器紀錄。${NOT_COUNTED}` };
  }
}

// ---------------------------------------------------------------------------
// the provider
// ---------------------------------------------------------------------------

/** A motion provider when a Gemini key is configured (the only provider with a documented image-to-video call here). */
export function motionProvider(env: Environment = process.env, request: FetchLike = fetch, options: MotionProviderOptions = {}): MotionProvider | null {
  const config = imageKey(env);
  if (!config || config.name !== "gemini") return null;
  const { key, wellFormed } = config;
  const models = motionModels(env);
  const resolution = motionResolution(env);
  const base = testBaseUrl(env) ?? GEMINI_BASE;
  const startTimeoutMs = options.startTimeoutMs ?? MOTION_START_TIMEOUT_MS;
  const waitBudgetMs = options.waitBudgetMs ?? MOTION_WAIT_BUDGET_MS;
  const checkTimeoutMs = options.checkTimeoutMs ?? MOTION_CHECK_TIMEOUT_MS;
  const headers: Record<string, string> = { "content-type": "application/json", "x-goog-api-key": key };
  const log = (level: "error" | "warn" | "info", event: string, fields: Record<string, LogValue>) => logLine(level, `motion-${event}`, { provider: "gemini", ...fields });
  /** background execution was refused once: this process stops asking for it */
  let background = true;

  const body = (model: string, r: MotionRequest, inBackground: boolean, loop: boolean): string =>
    JSON.stringify({
      model,
      input: [
        // the first image is the starting frame; a second one is the ending frame (the same still: a loop)
        { type: "image", data: r.image.data, mime_type: r.image.mediaType },
        ...(loop ? [{ type: "image", data: r.image.data, mime_type: r.image.mediaType }] : []),
        { type: "text", text: loop ? `${r.prompt} ${LOOP_SENTENCE}` : r.prompt },
      ],
      generation_config: { video_config: { task: "image_to_video" } },
      response_format: { type: "video", aspect_ratio: ASPECT[r.shape], resolution, duration: `${AI_MOTION_SECONDS}s` },
      ...(inBackground ? { background: true } : {}),
    });

  async function readInteraction(response: Response): Promise<Interaction | null> {
    try {
      if (Number(response.headers.get("content-length")) > RESPONSE_BYTES) return null;
      const { bytes, complete } = await readBounded(response, RESPONSE_BYTES);
      if (!complete) return null;
      const parsed = interactionSchema.safeParse(JSON.parse(bytes.toString("utf8")));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  /** The clip of a completed interaction: decoded, checked, measured. Throws (billed) when it cannot be used. */
  async function clipOf(interaction: Interaction, model: string, shape: MotionShape): Promise<GeneratedClip> {
    const unusable = (reason: string, detail: Record<string, LogValue> = {}) => {
      log("warn", "call", { model, result: "unusable", reason, ...detail });
      return new AiBackgroundError(502, `${LABEL} 回傳的影片無法使用（格式或大小不符）。${COUNTED}`, true, model);
    };
    const video = videoOf(interaction);
    if (!video) {
      log("warn", "call", { model, result: "no-video", status: interaction.status });
      throw new AiBackgroundError(502, `${LABEL} 這次沒有回傳影片。${COUNTED}可以再試一次。`, true, model);
    }
    let bytes: Buffer;
    if (video.data) {
      const text = video.data.replace(/\s+/g, "");
      if (!text || /[^A-Za-z0-9+/=]/.test(text)) throw unusable("base64");
      bytes = Buffer.from(text, "base64");
    } else {
      // a file reference: only from the API's own host, with the key in the header
      let url: URL;
      try {
        url = new URL(video.uri!);
      } catch {
        throw unusable("uri");
      }
      if (url.origin !== new URL(base).origin) throw unusable("uri-host");
      url.searchParams.delete("key");
      let file: Response;
      try {
        file = await request(url.href, { method: "GET", headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(checkTimeoutMs), cache: "no-store" });
      } catch (err) {
        throw new MotionRetryError(`下載影片時連線中斷（${networkErrorText(err)}）`);
      }
      if (!file.ok) throw file.status >= 500 || file.status === 429 ? new MotionRetryError(`下載影片時 ${LABEL} 回應 ${file.status}`) : unusable("download", { status: file.status });
      const read = await readBounded(file, MAX_AI_MOTION_BYTES + 1);
      bytes = read.bytes;
    }
    if (!bytes.length || bytes.length > MAX_AI_MOTION_BYTES) throw unusable("size", { bytes: bytes.length });
    const sniff = sniffMedia(bytes.subarray(0, 64));
    const family = sniff.kind === "media" ? sniff.family : null;
    if (family !== "mp4" && family !== "webm") throw unusable("format", { format: family ?? sniff.kind });
    // what the file says about itself; the request's own numbers where it does not say
    const info = clipInfo(bytes, family);
    const landscape = shape === "landscape";
    const height = resolution === "360p" ? 360 : 720;
    const width = Math.round((height * 16) / 9);
    const clip: GeneratedClip = {
      bytes,
      fileName: `motion.${family}`,
      width: info.width ?? (landscape ? width : height),
      height: info.height ?? (landscape ? height : width),
      duration: info.duration ?? AI_MOTION_SECONDS,
      model,
    };
    log("info", "call", { model, result: "video", format: family, bytes: bytes.length, width: clip.width, height: clip.height, seconds: clip.duration, tokens: interaction.usage?.total_output_tokens });
    return clip;
  }

  /** A terminal interaction that is not "completed": nothing was produced. */
  function ended(interaction: Interaction, model: string): AiBackgroundError {
    const status = interaction.status ?? "unknown";
    const detail = errorText(interaction);
    log("warn", "call", { model, result: "ended", status, message: redactProviderText(detail, key) });
    return new AiBackgroundError(SAFETY.test(detail) ? 422 : 502, endedMessage(status, detail), false, model);
  }

  return {
    name: "gemini",
    async start(r) {
      if (!wellFormed) {
        log("error", "config", { problem: "key-format" });
        throw new AiBackgroundError(503, keyFormatMessage("gemini"), false);
      }
      const tried: string[] = [];
      for (const model of models) {
        tried.push(model);
        // round 37: the still as both ends of the clip, until this model refuses the request once
        let loop = r.loop === true;
        for (;;) {
          const inBackground = background;
          const timeoutMs = inBackground ? startTimeoutMs : waitBudgetMs;
          const seconds = Math.round(timeoutMs / 1000);
          const signal = AbortSignal.timeout(timeoutMs);
          let response: Response;
          try {
            response = await request(`${base}/v1beta/interactions`, { method: "POST", headers, body: body(model, r, inBackground, loop), signal, redirect: "error", cache: "no-store" });
          } catch (err) {
            const name = err instanceof Error ? err.name : typeof err;
            const code = causeCode(err);
            if (signal.aborted || name === "TimeoutError" || name === "AbortError") {
              log("error", "timeout", { model, seconds, background: inBackground, counted: true });
              throw new AiBackgroundError(504, `${LABEL} 在 ${seconds} 秒內沒有回應，已停止等待。供應商可能仍會收費，所以${COUNTED}`, true, model);
            }
            const before = !!code && CONNECT_CODES.has(code);
            log("error", "network", { model, error: name, code, counted: !before });
            throw before
              ? new AiBackgroundError(502, `無法連線到 ${LABEL}（${networkErrorText(err)}），請稍後再試。${NOT_COUNTED}`, false, model)
              : new AiBackgroundError(502, `和 ${LABEL} 的連線中斷（${networkErrorText(err)}）。供應商可能已收到請求，所以${COUNTED}`, true, model);
          }
          if (!response.ok) {
            const failure = await readFailure(response);
            // the model does not take background execution: wait for the clip inside this request instead
            if (inBackground && failure.status === 400 && /background/i.test(failure.raw)) {
              log("warn", "provider-error", { model, status: failure.status, code: failure.code, kind: "no-background", message: redactProviderText(failure.message, key) });
              background = false;
              continue;
            }
            const kind = classify("gemini", failure, false);
            // the request with two frames was refused as malformed: the single first frame once (nothing was billed)
            if (loop && (kind === "bad-request" || kind === "optional-field")) {
              log("warn", "provider-error", { model, status: failure.status, code: failure.code, kind: "no-last-frame", message: redactProviderText(failure.message, key) });
              loop = false;
              continue;
            }
            log("error", "provider-error", { model, status: failure.status, code: failure.code, reason: failure.reasons[0], kind, message: redactProviderText(failure.message, key) });
            if (kind === "model-not-found") break;
            const { status, message } = startFailure(kind, tried);
            throw new AiBackgroundError(status, message, false, model);
          }
          const interaction = await readInteraction(response);
          if (!interaction) {
            log("warn", "call", { model, result: "unreadable", status: response.status });
            throw new AiBackgroundError(502, `${LABEL} 回傳的資料無法解讀，沒有可用的影片。${COUNTED}`, true, model);
          }
          const status = interaction.status ?? (videoOf(interaction) ? "completed" : "unknown");
          if (status === "completed") return { kind: "done", clip: await clipOf(interaction, model, r.shape), loop };
          if (RUNNING.has(status) && interaction.id) {
            log("info", "call", { model, result: "started", status, loop });
            return { kind: "pending", interaction: interaction.id, model, loop };
          }
          if (RUNNING.has(status) || status === "unknown") {
            log("warn", "call", { model, result: "unreadable", status });
            throw new AiBackgroundError(502, `${LABEL} 回傳的資料無法解讀，沒有可用的影片。${COUNTED}`, true, model);
          }
          throw ended(interaction, model);
        }
      }
      throw new AiBackgroundError(502, startFailure("model-not-found", tried).message, false, tried.at(-1));
    },

    async check(id, model, shape) {
      if (!/^[A-Za-z0-9_.:-]{1,200}$/.test(id)) return { kind: "failed", status: 502, message: `這次生成的紀錄不完整，無法取回影片。${COUNTED}`, billed: true };
      let response: Response;
      try {
        response = await request(`${base}/v1beta/interactions/${encodeURIComponent(id)}`, { method: "GET", headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(checkTimeoutMs), redirect: "error", cache: "no-store" });
      } catch (err) {
        log("warn", "check-network", { model, error: err instanceof Error ? err.name : typeof err, code: causeCode(err) });
        throw new MotionRetryError(`暫時連不上 ${LABEL}（${networkErrorText(err)}）`);
      }
      if (!response.ok) {
        const failure = await readFailure(response);
        log("warn", "check-error", { model, status: failure.status, code: failure.code, message: redactProviderText(failure.message, key) });
        if (failure.status === 404) return { kind: "failed", status: 502, message: `${LABEL} 找不到這次生成的紀錄（可能已過期），影片沒有取回。${COUNTED}`, billed: true };
        if (failure.status === 401 || failure.status === 403) return { kind: "failed", status: 502, message: `伺服器上的 ${LABEL} 金鑰無法取回這次生成的影片（金鑰換過或權限變了）。${COUNTED}`, billed: true };
        throw new MotionRetryError(`${LABEL} 暫時沒有回應（${failure.status}）`);
      }
      const interaction = await readInteraction(response);
      if (!interaction) throw new MotionRetryError(`${LABEL} 的回應無法解讀`);
      const status = interaction.status ?? (videoOf(interaction) ? "completed" : "unknown");
      if (status === "completed") {
        try {
          return { kind: "done", clip: await clipOf(interaction, model, shape) };
        } catch (err) {
          if (err instanceof AiBackgroundError) return { kind: "failed", status: err.status, message: err.message, billed: err.billed };
          throw err;
        }
      }
      if (RUNNING.has(status) || status === "unknown") return { kind: "pending" };
      const error = ended(interaction, model);
      return { kind: "failed", status: error.status, message: error.message, billed: false };
    },
  };
}
