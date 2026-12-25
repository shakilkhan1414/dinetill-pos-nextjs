import http from "node:http";
import { timingSafeEqual } from "node:crypto";
import type { BridgeConfig } from "./config.js";
import type { Devices } from "./devices.js";
import { createQueue, JobTimeoutError, QueueWaitError, targetKey, type Queue } from "./queue.js";
import type { PrintTarget, Transports } from "./transports/types.js";

export const BRIDGE_NAME = "momobucks-print-bridge";
export const MAX_BODY_BYTES = 1024 * 1024;

export interface ServerDeps {
  config: BridgeConfig;
  transports: Transports;
  devices: () => Promise<Devices>;
  version?: string;
  /** Per-job timeout (default 15 s). Ignored if `queue` is given. */
  jobTimeoutMs?: number;
  /** Max time a job may wait for earlier jobs on the same printer (default 4 s). Ignored if `queue` is given. */
  queueMaxWaitMs?: number;
  queue?: Queue;
  log?: (msg: string) => void;
}

class ClientGoneError extends Error {
  constructor() {
    super("cancelled: client gave up");
  }
}

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const LOCAL_HOSTNAMES = new Set(["127.0.0.1", "localhost", "[::1]"]);

function hostIsLocal(host: string | undefined): boolean {
  if (!host) return false;
  const hostname = host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0]!;
  return LOCAL_HOSTNAMES.has(hostname.toLowerCase());
}

function tokenMatches(given: string | string[] | undefined, expected: string): boolean {
  if (typeof given !== "string") return false;
  const a = Buffer.from(given, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "no-store",
  });
  res.end(text);
}

function readBody(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > limit) {
      req.resume(); // discard the rest so the 413 reaches the client
      return reject(new HttpError(413, "Print data is too large (max 1 MB)"));
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let tooBig = false;
    req.on("data", (chunk: Buffer) => {
      if (tooBig) return;
      size += chunk.length;
      if (size > limit) {
        tooBig = true;
        chunks.length = 0;
        reject(new HttpError(413, "Print data is too large (max 1 MB)"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!tooBig) resolve(Buffer.concat(chunks));
    });
    req.on("error", reject);
  });
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const hasControlChars = (s: string) => /[\u0000-\u001f\u007f]/.test(s);

/** For log lines: line breaks become " | ", other control characters a space. */
export function oneLine(s: string): string {
  return s.replace(/\r\n|\r|\n/g, " | ").replace(/[\u0000-\u001f\u007f]/g, " ");
}

function parseTarget(t: unknown): PrintTarget {
  if (!isObject(t)) throw new HttpError(400, "target is required");
  switch (t.type) {
    case "WINDOWS": {
      const name = t.printerName;
      if (typeof name !== "string" || name.trim() === "" || name.length > 256 || hasControlChars(name)) {
        throw new HttpError(400, "target.printerName must be a printer name");
      }
      return { type: "WINDOWS", printerName: name };
    }
    case "SERIAL": {
      const { path, baudRate } = t;
      if (typeof path !== "string" || !/^(COM\d{1,3}|\\\\\.\\COM\d{1,3}|\/dev\/[\w./-]+)$/i.test(path)) {
        throw new HttpError(400, "target.path must be a COM port such as COM5");
      }
      if (typeof baudRate !== "number" || !Number.isInteger(baudRate) || baudRate < 300 || baudRate > 4_000_000) {
        throw new HttpError(400, "target.baudRate must be a whole number such as 9600");
      }
      return { type: "SERIAL", path, baudRate };
    }
    case "NETWORK": {
      const { host, port } = t;
      if (typeof host !== "string" || !/^[A-Za-z0-9.\-:[\]]{1,253}$/.test(host)) {
        throw new HttpError(400, "target.host must be an IP address or host name");
      }
      if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) {
        throw new HttpError(400, "target.port must be between 1 and 65535");
      }
      return { type: "NETWORK", host: host.replace(/^\[(.*)\]$/, "$1"), port };
    }
    default:
      throw new HttpError(400, "target.type must be WINDOWS, SERIAL or NETWORK");
  }
}

function parseData(d: unknown): Buffer {
  if (typeof d !== "string" || d.length === 0 || d.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(d)) {
    throw new HttpError(400, "data must be non-empty base64");
  }
  return Buffer.from(d, "base64");
}

export function createServer(deps: ServerDeps): http.Server {
  const { config, transports, devices } = deps;
  const rawLog = deps.log ?? ((m: string) => console.log(`[${new Date().toISOString()}] ${m}`));
  // Job names, error texts and headers come from outside: one line, no control characters.
  const log = (m: string) => rawLog(oneLine(m));
  const version = deps.version ?? "0.0.0";
  const queue =
    deps.queue ?? createQueue({ timeoutMs: deps.jobTimeoutMs ?? 15_000, maxWaitMs: deps.queueMaxWaitMs ?? 4_000 });
  const allowed = new Set(config.allowedOrigins);

  async function print(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    // The POS gives up after ~20 s and may retry or print via the browser. If it
    // has disconnected, a job still waiting in the queue must not print.
    let clientGone = false;
    res.on("close", () => {
      if (!res.writableEnded) clientGone = true;
    });
    const body = await readBody(req, MAX_BODY_BYTES);
    let parsed: unknown;
    try {
      parsed = JSON.parse(body.toString("utf8"));
    } catch {
      throw new HttpError(400, "Body must be JSON");
    }
    if (!isObject(parsed)) throw new HttpError(400, "Body must be a JSON object");
    const target = parseTarget(parsed.target);
    const data = parseData(parsed.data);
    const jobName = typeof parsed.jobName === "string" && parsed.jobName ? parsed.jobName.slice(0, 120) : "Momobucks";
    const key = targetKey(target);
    const started = Date.now();
    try {
      await queue.run(key, (signal) => {
        if (clientGone) throw new ClientGoneError();
        switch (target.type) {
          case "WINDOWS":
            return transports.WINDOWS(target, data, jobName, signal);
          case "SERIAL":
            return transports.SERIAL(target, data, jobName, signal);
          case "NETWORK":
            return transports.NETWORK(target, data, jobName, signal);
        }
      });
      log(`printed "${jobName}" (${data.length} bytes) to ${key} in ${Date.now() - started} ms`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log(`FAILED "${jobName}" to ${key}: ${message}`);
      const status =
        err instanceof JobTimeoutError ? 504 : err instanceof QueueWaitError ? 503 : err instanceof ClientGoneError ? 499 : 502;
      throw new HttpError(status, message);
    }
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const origin = req.headers.origin;

    // DNS-rebinding guard: the Host must be a loopback name.
    if (!hostIsLocal(req.headers.host)) throw new HttpError(403, "Host not allowed");

    if (origin !== undefined) {
      if (!allowed.has(origin)) throw new HttpError(403, "Origin not allowed");
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
    }

    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Bridge-Token");
      res.setHeader("Access-Control-Max-Age", "600");
      if (req.headers["access-control-request-private-network"] === "true") {
        res.setHeader("Access-Control-Allow-Private-Network", "true");
      }
      res.writeHead(204);
      res.end();
      return;
    }

    if (url.pathname === "/health") {
      if (req.method !== "GET") throw new HttpError(405, "Method not allowed");
      sendJson(res, 200, { ok: true, version, name: BRIDGE_NAME });
      return;
    }

    if (!tokenMatches(req.headers["x-bridge-token"], config.token)) {
      req.resume();
      throw new HttpError(403, "Missing or wrong bridge token");
    }

    if (url.pathname === "/devices") {
      if (req.method !== "GET") throw new HttpError(405, "Method not allowed");
      sendJson(res, 200, await devices());
      return;
    }

    if (url.pathname === "/print") {
      if (req.method !== "POST") throw new HttpError(405, "Method not allowed");
      await print(req, res);
      sendJson(res, 200, { ok: true });
      return;
    }

    throw new HttpError(404, "Not found");
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      req.resume(); // drain any unread body
      const status = err instanceof HttpError ? err.status : 500;
      const message = err instanceof Error ? err.message : "Internal error";
      if (status === 500) log(`internal error: ${err instanceof Error ? (err.stack ?? message) : message}`);
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (status === 403 && (message === "Origin not allowed" || message === "Host not allowed")) {
        res.removeHeader("Access-Control-Allow-Origin");
        log(`rejected ${req.method} ${req.url} (${message}: ${req.headers.origin ?? req.headers.host})`);
      }
      if (status === 413) {
        // Stop reading the oversized body once the 413 is on its way.
        res.setHeader("Connection", "close");
        res.on("finish", () => req.destroy());
      }
      sendJson(res, status, { ok: false, error: message });
    });
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  return server;
}
