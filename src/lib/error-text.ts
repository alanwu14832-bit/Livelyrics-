// A failed request in the operator's words. On its own, so that a light page need not load the stage for it.

const CJK = /[㐀-鿿豈-﫿]/;

/** A request that never got an answer, told apart from a TypeError of the code around it: `api.….catch(unreached)`. */
export class Unreached extends Error {}
export function unreached(err: unknown): never {
  throw err instanceof TypeError ? new Unreached(err.message) : err;
}

/** The server said no, in its own words. Any other failure (no connection, a gateway's page) leaves open what it did. */
export const saidNo = (err: unknown): boolean => err instanceof Error && !(err instanceof TypeError) && CJK.test(err.message);

/**
 * An error as a Traditional Chinese sentence: the server's own message when it is one, a connection
 * line for a failed fetch, the fallback for anything else (`502 Bad Gateway`, a parser message).
 */
export function errorText(err: unknown, fallback: string): string {
  if (err instanceof TypeError || err instanceof Unreached) return "無法連線到伺服器，請確認網路後再試。";
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return message && CJK.test(message) ? message : fallback;
}
