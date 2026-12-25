import { APP_VERSION } from "@/lib/version";

/** Body of GET /api/health. Never contains error text, hosts or credentials. */
export type Health = {
  ok: boolean;
  version: string;
  db: "up" | "down";
  time: string;
};

export const HEALTH_DB_TIMEOUT_MS = 3000;

// Log only when the database state changes, so a monitor polling every minute
// does not flood the server log while the database is down.
let lastDb: Health["db"] | null = null;

/**
 * Runs `ping` (a trivial query) with a timeout and reports the result. Never
 * throws: any failure, including `ping` throwing synchronously, is "down".
 */
export async function checkHealth(
  ping: () => Promise<unknown>,
  timeoutMs: number = HEALTH_DB_TIMEOUT_MS,
  now: () => Date = () => new Date(),
): Promise<Health> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let db: Health["db"];
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("health check timed out")), timeoutMs);
    });
    await Promise.race([Promise.resolve().then(ping), timeout]);
    db = "up";
  } catch (e) {
    db = "down";
    if (lastDb !== "down") {
      // Server log only (the response never carries it). Name, not message:
      // driver messages can contain the user name and host.
      console.error("[health] database unreachable:", e instanceof Error ? e.name : typeof e);
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (db === "up" && lastDb === "down") console.error("[health] database reachable again");
  lastDb = db;
  return { ok: db === "up", version: APP_VERSION, db, time: now().toISOString() };
}
