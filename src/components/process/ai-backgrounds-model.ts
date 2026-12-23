// AI 背景圖 panel (設計總覽): the parts of the panel that are not React — reading the route's answers
// (robust to the platform's HTML / text error pages), how many stills a press may ask for, the
// copy, and the one-still-per-request loop with its stop. Contract: src/lib/ai-background.ts.

import { AI_BACKGROUND_PROVIDER_LABEL, type AiBackgroundProvider, type AiBackgroundResponse, type AiBackgroundStatus, type AiReferenceItem } from "@/lib/ai-background";

/**
 * A request that did not give a usable answer. `uncertain`: the server may still be generating
 * (the connection dropped, or a timeout / proxy page came back instead of the route's JSON), so the
 * page re-reads the status before it offers the button again.
 */
export class BackgroundRequestError extends Error {
  readonly status: number;
  readonly uncertain: boolean;
  constructor(message: string, status: number, uncertain: boolean) {
    super(message);
    this.name = "BackgroundRequestError";
    this.status = status;
    this.uncertain = uncertain;
  }
}

function isResponseShape(body: Record<string, unknown>): boolean {
  return (
    typeof body.enabled === "boolean" &&
    typeof body.kept === "number" &&
    typeof body.maxKept === "number" &&
    typeof body.calls === "number" &&
    typeof body.maxCalls === "number" &&
    typeof body.running === "boolean" &&
    Array.isArray(body.assets)
  );
}

/** The route's answer, or a BackgroundRequestError with a Traditional Chinese message (never a parser's). */
export async function readBackgroundResponse(response: Response): Promise<AiBackgroundResponse> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const record = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  if (response.ok && record && isResponseShape(record)) return record as unknown as AiBackgroundResponse;
  if (!response.ok && record && typeof record.error === "string" && record.error.trim()) {
    throw new BackgroundRequestError(record.error, response.status, false);
  }
  // no readable answer: a platform timeout page, a proxy error, an empty or cut body
  throw new BackgroundRequestError(
    response.status === 504 ? "伺服器等待逾時。" : `伺服器的回應無法讀取（狀態 ${response.status}）。`,
    response.status,
    true,
  );
}

/** fetch() itself failed (the connection dropped, the phone slept): nothing is known about the request. */
export function connectionError(): BackgroundRequestError {
  return new BackgroundRequestError("連線中斷。", 0, true);
}

/** How many stills one press may ask for now: the free places, and the calls left. */
export function pickable(status: Pick<AiBackgroundStatus, "maxKept" | "calls" | "maxCalls">, kept: number): number {
  return Math.max(0, Math.min(status.maxKept - kept, status.maxCalls - status.calls));
}

export function countsLine(status: Pick<AiBackgroundStatus, "maxKept" | "calls" | "maxCalls">, kept: number): string {
  return `目前保留 ${kept}／${status.maxKept} 張・這首歌已用 ${status.calls}／${status.maxCalls} 次`;
}

export function consentLine(provider: AiBackgroundProvider | undefined): string {
  const who = provider ? ` ${AI_BACKGROUND_PROVIDER_LABEL[provider]} ` : "生圖服務";
  return `每按一次生成會向${who}付費一次；逾時或圖片不能用也算一次。`;
}

/** A reference picture with the address the page shows it from (round 32). */
export interface ReferenceThumb extends AiReferenceItem {
  url: string;
}

/** What leaves the server with a press: the text description, and the pictures when the switch is on. */
export function sentLine(references: number): string {
  return references > 0
    ? `送出曲風、意象與配色的文字描述，以及下面 ${references} 張參考圖；文字不含歌詞、歌名與團名。`
    : "只送出曲風、意象與配色的文字描述，不含歌詞、歌名與團名。";
}

/** Under the reference switch: what turning it on means, in plain words. */
export function referenceNote(on: boolean, count: number, provider: AiBackgroundProvider | undefined): string {
  const who = provider ? AI_BACKGROUND_PROVIDER_LABEL[provider] : "生圖服務";
  return on
    ? `開啟中：這 ${count} 張圖會連同文字描述送到 ${who}，只當風格參考（質感、光線、氛圍），不照抄構圖，也不把圖上的字或人畫進去。圖上如果印有團名或專輯名，也會一起送出。`
    : `關閉中：只送文字描述。開啟後會把這 ${count} 張圖送到 ${who} 當風格參考，背景圖會更貼近樂團自己的視覺。`;
}

/** After a press with the switch on: how many of the new stills really had the pictures. */
export function referenceOutcome(done: number, withPictures: number): string {
  if (done <= 0) return "";
  if (withPictures >= done) return "已參考樂團的圖片。";
  if (withPictures <= 0) return "參考圖讀不到，這次只用了文字描述。";
  return `其中 ${withPictures} 張參考了樂團的圖片，其餘只用了文字描述。`;
}

/** The operator's choice is remembered on this computer (off until they turn it on once). */
const REFERENCES_PREF = "livelyrics.ai-background.references";
export function readReferencesPref(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(REFERENCES_PREF) === "1";
  } catch {
    return false;
  }
}
export function writeReferencesPref(on: boolean): void {
  try {
    window.localStorage.setItem(REFERENCES_PREF, on ? "1" : "0");
  } catch {
    /* private mode: the choice lasts for this visit */
  }
}

/** 「正在生成第 2／3 張…」 */
export function progressLine(index: number, total: number): string {
  return total > 1 ? `正在生成第 ${index}／${total} 張…` : "正在生成背景圖…";
}

/** What the folded 「電影感的設定」 says of a paid job inside it: what is being made, or that it failed; null = nothing to say. */
export function foldedJobLine(job: { run: { index: number; total: number } | null; material: boolean; clip: boolean; failed: boolean }): string | null {
  if (job.run) return progressLine(job.run.index, job.run.total);
  if (job.material) return "正在替字卡上質感…";
  if (job.clip) return "正在製作動態背景…";
  return job.failed ? "剛才的生成沒有完成，展開看原因" : null;
}

/** What a dropped request turned out to have done, from the status before it and the status after it. */
export function verifiedLine(before: { calls: number; kept: number }, after: Pick<AiBackgroundStatus, "calls" | "kept">): string {
  if (after.kept > before.kept) return "已確認：剛才那張已經生成，存在下方。";
  if (after.calls > before.calls) return "已確認：剛才那張沒有存下來，這次已計入生成次數。";
  return "已確認：剛才那張沒有生成，這次不計入生成次數。";
}

export interface GenerateOutcome {
  /** stills this press saved */
  done: number;
  /** the operator pressed 停止 (or left the page) before the last one */
  stopped: boolean;
  /** the server's reason the next still could not be bought (another tab, a limit) */
  blocked?: string;
  /** the request that failed */
  error?: unknown;
  /** the song's calls after the last answer */
  calls: number;
}

/**
 * One request per still, each posting the `calls` of the answer before it (`expectCalls`), so a
 * stale page, a double press or a replay is refused by the server instead of buying twice. Stops
 * before the next still when `stopped()` says so; stops at the first failure.
 */
export async function generateStills({
  total,
  expectCalls,
  post,
  onStart,
  onImage,
  stopped,
}: {
  total: number;
  expectCalls: number;
  post: (expectCalls: number) => Promise<AiBackgroundResponse>;
  onStart?: (index: number) => void;
  onImage: (answer: AiBackgroundResponse, index: number) => void;
  stopped: () => boolean;
}): Promise<GenerateOutcome> {
  let calls = expectCalls;
  let done = 0;
  for (let index = 1; index <= total; index++) {
    if (stopped()) return { done, stopped: true, calls };
    onStart?.(index);
    let answer: AiBackgroundResponse;
    try {
      answer = await post(calls);
    } catch (error) {
      return { done, stopped: false, error, calls };
    }
    calls = answer.calls;
    done++;
    onImage(answer, index);
    if (index < total && (!answer.enabled || answer.blocked)) return { done, stopped: false, blocked: answer.blocked ?? "目前不能再生成。", calls };
  }
  return { done, stopped: false, calls };
}
