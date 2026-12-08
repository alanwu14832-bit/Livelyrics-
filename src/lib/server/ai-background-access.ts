// AI 背景圖: whether this server may spend the owner's image key, and who may press the button.
//
//   enabled   a key is configured (GEMINI_API_KEY preferred, else OPENAI_API_KEY) AND the deployment is
//             not an open cloud one. A cloud deployment (Postgres + Blob, or anything on Vercel) without
//             LIVELYRICS_PASSWORD lets anyone with the URL press the button, so the feature stays off
//             there ("needs-password") until the password gate (src/proxy.ts) is on.
//   keyProblem a key that cannot be sent in an HTTP header (an invisible, full-width or control
//             character from a copy-paste): reported as a key problem before any request.
//
// Pure apart from reading the environment and the storage mode; nothing here touches the network.

import { AI_BACKGROUND_PROVIDER_LABEL, type AiBackgroundDisabledReason, type AiBackgroundProvider } from "@/lib/ai-background";
import { authPassword } from "./auth";
import { HttpError } from "./http";
import { resolveStorageConfig, storageMode } from "./store";

type Environment = Readonly<Record<string, string | undefined>>;

/** What an HTTP header value may carry: printable ASCII without spaces (a wrong but clean key is the provider's to refuse). */
const KEY_SHAPE = /^[\x21-\x7e]{1,512}$/;

export interface ImageKey {
  name: AiBackgroundProvider;
  key: string;
  /** false: the key has a character a header cannot carry (it is never sent) */
  wellFormed: boolean;
}

/** The configured image key: Gemini first, else OpenAI; whitespace-only counts as missing. */
export function imageKey(env: Environment = process.env): ImageKey | null {
  for (const [name, variable] of [["gemini", "GEMINI_API_KEY"], ["openai", "OPENAI_API_KEY"]] as const) {
    const key = env[variable]?.trim();
    if (key) return { name, key, wellFormed: KEY_SHAPE.test(key) };
  }
  return null;
}

/** 繁中: the key cannot be used as typed. */
export function keyFormatMessage(provider: AiBackgroundProvider): string {
  return `伺服器上的 ${AI_BACKGROUND_PROVIDER_LABEL[provider]} 金鑰格式不正確（含有空白、換行或看不見的字元），請在部署設定重新貼上金鑰。`;
}

/** A deployment anyone on the internet may reach: cloud storage, or running on Vercel at all. */
export function publicDeployment(env: Environment = process.env): boolean {
  return storageMode() === "cloud" || resolveStorageConfig(env).onVercel;
}

export interface AiBackgroundAccess {
  enabled: boolean;
  disabledReason?: AiBackgroundDisabledReason;
  provider?: AiBackgroundProvider;
  /** 繁中: a configured key that cannot be used (the feature is on but every press is refused) */
  keyProblem?: string;
}

export function aiBackgroundAccess(env: Environment = process.env): AiBackgroundAccess {
  const key = imageKey(env);
  if (!key) return { enabled: false, disabledReason: "no-key" };
  if (publicDeployment(env) && !authPassword(env)) return { enabled: false, disabledReason: "needs-password", provider: key.name };
  return { enabled: true, provider: key.name, ...(key.wellFormed ? {} : { keyProblem: keyFormatMessage(key.name) }) };
}

/** 繁中: why the feature is off (the POST refusal and the status's `blocked`). */
export function disabledMessage(access: AiBackgroundAccess): string {
  if (access.disabledReason === "needs-password") {
    return "這個雲端部署沒有設定登入密碼，任何知道網址的人都能使用，所以 AI 背景圖先關閉。請先在部署設定加上 LIVELYRICS_PASSWORD。";
  }
  return "伺服器沒有設定生圖金鑰，AI 背景圖目前關閉。已存的背景圖仍會照常使用。";
}

function hostnameOf(value: string | null | undefined): string | null {
  const first = value?.split(",")[0]?.trim();
  if (!first) return null;
  try {
    return new URL(`http://${first}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * The button's POST must come from this site's own page. Behind Vercel or a chain of proxies the
 * scheme and port the browser saw are not reliable, so: the browser's own `sec-fetch-site` decides
 * when it says same-origin / none / cross-site; otherwise only the Origin's hostname is compared
 * with the forwarded (first entry) or Host hostname. A request without either header (a script on
 * the operator's machine) passes; the password gate still applies to it.
 */
export function assertSameSite(req: Request): void {
  const site = req.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (site === "same-origin" || site === "none") return;
  if (site === "cross-site") throw new HttpError(403, "只能從本網站的頁面生成背景圖。");
  const origin = req.headers.get("origin");
  if (!origin) return;
  let originHost: string;
  try {
    originHost = new URL(origin).hostname.toLowerCase();
  } catch {
    throw new HttpError(403, "只能從本網站的頁面生成背景圖。");
  }
  const own = hostnameOf(req.headers.get("x-forwarded-host")) ?? hostnameOf(req.headers.get("host")) ?? new URL(req.url).hostname.toLowerCase();
  if (originHost !== own) throw new HttpError(403, "只能從本網站的頁面生成背景圖。");
}
