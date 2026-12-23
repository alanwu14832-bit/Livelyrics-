// A failed request in the operator's words. On its own, so that a light page need not load the stage for it.

const CJK = /[㐀-鿿豈-﫿]/;

/**
 * An error as a Traditional Chinese sentence: the server's own message when it is one, a connection
 * line for a failed fetch, the fallback for anything else (`502 Bad Gateway`, a parser message).
 */
export function errorText(err: unknown, fallback: string): string {
  if (err instanceof TypeError) return "無法連線到伺服器，請確認網路後再試。";
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return message && CJK.test(message) ? message : fallback;
}
