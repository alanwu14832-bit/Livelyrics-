import { z } from "zod";
import { MAX_AI_BACKGROUND_BYTES } from "@/lib/ai-background";
import { HttpError } from "./http";
import { sniffMedia } from "./asset-files";
import { decodeSample, imageSize } from "./research/image-decode";

// Both endpoints support a widescreen request. Keep provider IDs here rather than in client code.
export const IMAGE_MODELS = { gemini: "gemini-3.1-flash-image", openai: "gpt-image-2.5-flare" } as const;
const BASE64_BYTES = Math.ceil(MAX_AI_BACKGROUND_BYTES / 3) * 4;
const RESPONSE_BYTES = BASE64_BYTES + 64 * 1024;
const IMAGE_TIMEOUT_MS = 37_000;
const MAX_ATTEMPTS = 2;

type ProviderName = keyof typeof IMAGE_MODELS;
type Environment = Readonly<Record<string, string | undefined>>;

export interface GeneratedImage {
  bytes: Uint8Array;
  fileName: string;
  width: number;
  height: number;
}

export interface BackgroundProvider {
  generate(prompt: string): Promise<GeneratedImage>;
}

function configured(env: Environment): { name: ProviderName; key: string } | null {
  const gemini = env.GEMINI_API_KEY?.trim();
  const openai = env.OPENAI_API_KEY?.trim();
  if (gemini) return { name: "gemini", key: gemini };
  if (openai) return { name: "openai", key: openai };
  return null;
}

export function aiBackgroundEnabled(): boolean {
  return configured(process.env) !== null;
}

const geminiSchema = z.object({
  candidates: z.array(z.object({
    content: z.object({
      parts: z.array(z.object({ thought: z.boolean().optional(), inlineData: z.object({ data: z.string() }).optional() })),
    }).optional(),
  })),
});
const openAiSchema = z.object({ data: z.array(z.object({ b64_json: z.string() })) });
const badImage = () => new HttpError(502, "生圖服務回傳的圖片無效，舞台會繼續使用原本的畫面。");

async function boundedJson(response: Response): Promise<unknown> {
  if (!response.body || Number(response.headers.get("content-length")) > RESPONSE_BYTES) throw badImage();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > RESPONSE_BYTES) {
        void reader.cancel().catch(() => {});
        throw badImage();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks, size).toString("utf8"));
  } catch {
    throw badImage();
  }
}

function decodeImage(data: string | undefined): GeneratedImage {
  if (!data || data.length > BASE64_BYTES || data.length % 4 || /[^A-Za-z0-9+/=]/.test(data)) throw badImage();
  const bytes = Buffer.from(data, "base64");
  if (bytes.length > MAX_AI_BACKGROUND_BYTES || bytes.toString("base64") !== data) throw badImage();
  const type = sniffMedia(bytes);
  if (type.kind !== "media" || (type.family !== "jpeg" && type.family !== "png")) throw badImage();
  const size = imageSize(bytes, type.family);
  // Generators can round dimensions for 16:9. Center-crop the small difference in the renderer.
  if (!size || Math.min(size.width, size.height) < 256 || Math.max(size.width, size.height) > 2048 ||
      Math.abs(size.width / size.height - 16 / 9) > 0.045 || !decodeSample(bytes, type.family)) throw badImage();
  return { bytes, fileName: type.family === "jpeg" ? "stage.jpg" : "stage.png", ...size };
}

export function backgroundProvider(env: Environment = process.env, request = fetch, timeoutMs = IMAGE_TIMEOUT_MS): BackgroundProvider | null {
  const config = configured(env);
  if (!config) return null;
  const { name, key } = config;
  const gemini = name === "gemini";
  const url = gemini
    ? `https://generativelanguage.googleapis.com/v1beta/models/${IMAGE_MODELS.gemini}:generateContent`
    : "https://api.openai.com/v1/images/generations";
  return {
    async generate(prompt) {
      const body = gemini
        ? { contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "16:9", imageSize: "1K" } } }
        : { model: IMAGE_MODELS.openai, prompt, n: 1, size: "1536x864", quality: "low", output_format: "jpeg", background: "opaque" };
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (gemini) headers["x-goog-api-key"] = key;
      else headers.Authorization = `Bearer ${key}`;

      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const signal = AbortSignal.timeout(timeoutMs);
        try {
          const response = await request(url, { method: "POST", headers, body: JSON.stringify(body), signal, redirect: "error", cache: "no-store" });
          if (response.ok) {
            const result = await boundedJson(response);
            if (gemini) {
              const parsed = geminiSchema.safeParse(result);
              if (!parsed.success) throw badImage();
              const images = parsed.data.candidates.flatMap((c) => c.content?.parts ?? []).filter((part) => !part.thought && part.inlineData);
              if (images.length !== 1) throw badImage();
              return decodeImage(images[0].inlineData?.data);
            }
            const parsed = openAiSchema.safeParse(result);
            if (!parsed.success || parsed.data.data.length !== 1) throw badImage();
            return decodeImage(parsed.data.data[0].b64_json);
          }
          void response.body?.cancel().catch(() => {});
          if ([400, 401, 403].includes(response.status)) {
            // Gemini may use 400 for an invalid API key, while both can refuse a request.
            throw new HttpError(502, "生圖服務拒絕請求，請確認伺服器的 API 金鑰、模型權限及帳務設定。");
          }
          if (response.status === 429 && attempt + 1 < MAX_ATTEMPTS) {
            const delay = Number(response.headers.get("retry-after") ?? "1");
            if (Number.isFinite(delay) && delay >= 0 && delay <= 2) {
              await new Promise<void>((resolve) => setTimeout(resolve, delay * 1000));
              continue;
            }
          }
          if (response.status === 429) throw new HttpError(429, "生圖服務已達用量限制，請稍後再試。");
          throw new HttpError(502, "生圖服務暫時無法完成請求，請稍後再試。");
        } catch (err) {
          if (err instanceof HttpError) throw err;
          // A timeout/network failure can happen after a provider accepted a paid request.
          // Only explicitly rate-limited requests are retried automatically.
          if (signal.aborted) throw new HttpError(504, "生圖服務回應逾時。已存的圖片會保留，請稍後再試。");
          throw new HttpError(502, "無法連線到生圖服務，請稍後再試。");
        }
      }
      throw new HttpError(429, "生圖服務已達用量限制，請稍後再試。");
    },
  };
}
