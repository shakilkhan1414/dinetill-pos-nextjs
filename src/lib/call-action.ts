import type { ActionResult } from "@/server/action";

export const NETWORK_ERROR = "Couldn't reach the server. Check the connection and try again.";

/** Runs a server action from the browser; a lost connection becomes an ordinary error result. */
export async function callAction<T>(action: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await action();
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
}
