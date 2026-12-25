/**
 * Browser client for the local Momobucks print bridge (apps/print-bridge).
 * Every call has a timeout; failures are `BridgeError`s with a `kind`:
 * - `unreachable`: bridge not running / blocked / timed out / not the bridge
 * - `unauthorized`: wrong or missing token
 * - `busy`: HTTP 503, the printer was busy with other jobs; this job was NOT printed (safe to retry)
 * - `printer`: the bridge answered with an error (printer offline, bad target…)
 */

export type BridgeTarget =
  | { type: "WINDOWS"; printerName: string }
  | { type: "SERIAL"; path: string; baudRate: number }
  | { type: "NETWORK"; host: string; port: number };

export type BridgeHealth = { ok: true; version: string; name: "momobucks-print-bridge" };
export type BridgeDevices = {
  printers: { name: string; driver: string; port: string }[];
  serialPorts: { path: string; friendlyName?: string }[];
};

export type BridgeErrorKind = "unreachable" | "unauthorized" | "printer" | "busy";

export class BridgeError extends Error {
  constructor(
    public readonly kind: BridgeErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "BridgeError";
  }
}

export type BridgeClient = {
  health(): Promise<BridgeHealth>;
  devices(): Promise<BridgeDevices>;
  print(target: BridgeTarget, bytes: Uint8Array, jobName?: string): Promise<void>;
};

/** Timeout for `/health` and `/devices`. */
export const BRIDGE_TIMEOUT_MS = 8_000;
/** Timeout for `/print`: the bridge allows 15 s per job, plus queueing behind another job. */
export const BRIDGE_PRINT_TIMEOUT_MS = 20_000;
export const BRIDGE_UNREACHABLE = "Print bridge is not running on this computer";
export const BRIDGE_TIMEOUT = "The print bridge did not answer in time";
export const BRIDGE_UNAUTHORIZED = "The print bridge token is wrong — check Settings → Printers";
export const PRINTER_BUSY = "The printer is busy with other jobs";
const NOT_BRIDGE = "Something else is answering at the print bridge address";

/** Base64 of raw bytes (works in browsers and Node). */
export function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

type FetchFn = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export function bridgeClient(
  url: string,
  token: string | null | undefined,
  opts: { fetch?: FetchFn; timeoutMs?: number; printTimeoutMs?: number } = {},
): BridgeClient {
  const base = url.trim().replace(/\/+$/, "");
  const fetchFn: FetchFn = opts.fetch ?? ((i, init) => fetch(i, init));
  const timeoutMs = opts.timeoutMs ?? BRIDGE_TIMEOUT_MS;
  const printTimeoutMs = opts.printTimeoutMs ?? BRIDGE_PRINT_TIMEOUT_MS;

  async function call(path: string, init: { method: "GET" | "POST"; body?: unknown; auth: boolean; timeoutMs?: number }): Promise<unknown> {
    const headers: Record<string, string> = {};
    if (init.auth) headers["X-Bridge-Token"] = token ?? "";
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    const ctrl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, init.timeoutMs ?? timeoutMs);
    let res: Response;
    let body: unknown;
    try {
      res = await fetchFn(`${base}${path}`, {
        method: init.method,
        headers,
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal: ctrl.signal,
        cache: "no-store",
      });
      body = await res.json().catch(() => undefined);
    } catch {
      // Network error, CORS rejection (origin not allowed) or abort.
      throw new BridgeError("unreachable", timedOut ? BRIDGE_TIMEOUT : BRIDGE_UNREACHABLE);
    } finally {
      clearTimeout(timer);
    }
    const error =
      body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string"
        ? (body as { error: string }).error
        : undefined;
    if (res.status === 401 || (res.status === 403 && /token/i.test(error ?? ""))) {
      throw new BridgeError("unauthorized", BRIDGE_UNAUTHORIZED);
    }
    if (res.status === 503) throw new BridgeError("busy", error ?? PRINTER_BUSY);
    if (!res.ok || (body && typeof body === "object" && (body as { ok?: unknown }).ok === false)) {
      throw new BridgeError("printer", error ?? `The print bridge answered ${res.status}`);
    }
    return body;
  }

  return {
    async health() {
      const body = await call("/health", { method: "GET", auth: false });
      const b = body as Partial<BridgeHealth> | undefined;
      if (!b || b.ok !== true || b.name !== "momobucks-print-bridge") throw new BridgeError("unreachable", NOT_BRIDGE);
      return { ok: true, version: typeof b.version === "string" ? b.version : "?", name: "momobucks-print-bridge" };
    },
    async devices() {
      const b = (await call("/devices", { method: "GET", auth: true })) as Partial<BridgeDevices> | undefined;
      return {
        printers: Array.isArray(b?.printers) ? b.printers : [],
        serialPorts: Array.isArray(b?.serialPorts) ? b.serialPorts : [],
      };
    },
    async print(target, bytes, jobName) {
      await call("/print", {
        method: "POST",
        auth: true,
        timeoutMs: printTimeoutMs,
        body: { target, data: toBase64(bytes), ...(jobName ? { jobName } : {}) },
      });
    },
  };
}
