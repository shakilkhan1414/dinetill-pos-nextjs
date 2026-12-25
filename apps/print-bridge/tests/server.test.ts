import net from "node:net";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createServer } from "../src/server.js";
import { createNetworkTransport } from "../src/transports/network.js";
import type { BridgeConfig } from "../src/config.js";
import type { Devices } from "../src/devices.js";
import type { Transport, Transports } from "../src/transports/types.js";
import { close, listen, request, sleep } from "./helpers.js";

const TOKEN = "a".repeat(64);
const ORIGIN = "http://localhost:3000";
const config: BridgeConfig = {
  port: 17777,
  token: TOKEN,
  allowedOrigins: [ORIGIN, "http://127.0.0.1:3000"],
};

const devicesFixture: Devices = {
  printers: [{ name: "EPSON TM-T20II Receipt", driver: "EPSON TM-T20II", port: "USB001" }],
  serialPorts: [{ path: "COM5", friendlyName: "Standard Serial over Bluetooth link (COM5)" }],
};

const noop: Transport = async () => {};

function fakeTransports(overrides: Partial<Transports> = {}): Transports {
  return { WINDOWS: noop, SERIAL: noop, NETWORK: noop, ...overrides };
}

let servers: http.Server[] = [];
let tcpServers: net.Server[] = [];

async function start(opts: { transports?: Transports; jobTimeoutMs?: number; queueMaxWaitMs?: number } = {}) {
  const server = createServer({
    config,
    transports: opts.transports ?? fakeTransports(),
    devices: async () => devicesFixture,
    jobTimeoutMs: opts.jobTimeoutMs,
    queueMaxWaitMs: opts.queueMaxWaitMs,
    log: () => {},
  });
  servers.push(server);
  const port = await listen(server);
  return port;
}

const auth = { "X-Bridge-Token": TOKEN };
const json = { "Content-Type": "application/json" };

function printBody(target: unknown, data: Buffer, jobName?: string) {
  return JSON.stringify({ target, data: data.toString("base64"), jobName });
}

afterEach(async () => {
  await Promise.all(servers.map(close));
  await Promise.all(tcpServers.map((s) => new Promise((r) => s.close(r))));
  servers = [];
  tcpServers = [];
});

describe("GET /health", () => {
  it("answers 200 without a token", async () => {
    const port = await start();
    const res = await request(port, { path: "/health" });
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ ok: true, version: expect.any(String), name: "momobucks-print-bridge" });
  });

  it("adds CORS headers for an allowed origin", async () => {
    const port = await start();
    const res = await request(port, { path: "/health", headers: { Origin: ORIGIN } });
    expect(res.status).toBe(200);
    expect(res.headers["access-control-allow-origin"]).toBe(ORIGIN);
  });
});

describe("token", () => {
  it("GET /devices without a token -> 403", async () => {
    const port = await start();
    const res = await request(port, { path: "/devices" });
    expect(res.status).toBe(403);
    expect(res.json()).toMatchObject({ ok: false });
  });

  it("GET /devices with a wrong token -> 403", async () => {
    const port = await start();
    const res = await request(port, { path: "/devices", headers: { "X-Bridge-Token": "b".repeat(64) } });
    expect(res.status).toBe(403);
  });

  it("GET /devices with the token -> 200 and the device list", async () => {
    const port = await start();
    const res = await request(port, { path: "/devices", headers: auth });
    expect(res.status).toBe(200);
    expect(res.json()).toEqual(devicesFixture);
  });

  it("POST /print without a token -> 403 and nothing printed", async () => {
    let called = false;
    const port = await start({ transports: fakeTransports({ NETWORK: async () => void (called = true) }) });
    const res = await request(port, {
      method: "POST",
      path: "/print",
      headers: json,
      body: printBody({ type: "NETWORK", host: "127.0.0.1", port: 9100 }, Buffer.from("x")),
    });
    expect(res.status).toBe(403);
    expect(called).toBe(false);
  });
});

describe("CORS / origin", () => {
  it("rejects a disallowed Origin with 403 and no CORS allow header (even with the token)", async () => {
    const port = await start();
    const res = await request(port, { path: "/devices", headers: { ...auth, Origin: "https://evil.example" } });
    expect(res.status).toBe(403);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("rejects a preflight from a disallowed Origin", async () => {
    const port = await start();
    const res = await request(port, {
      method: "OPTIONS",
      path: "/print",
      headers: {
        Origin: "https://evil.example",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Private-Network": "true",
      },
    });
    expect(res.status).toBe(403);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    expect(res.headers["access-control-allow-private-network"]).toBeUndefined();
  });

  it("answers a Private Network Access preflight from an allowed origin with 204", async () => {
    const port = await start();
    const res = await request(port, {
      method: "OPTIONS",
      path: "/print",
      headers: {
        Origin: ORIGIN,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type,x-bridge-token",
        "Access-Control-Request-Private-Network": "true",
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe(ORIGIN);
    expect(res.headers["access-control-allow-private-network"]).toBe("true");
    expect(String(res.headers["access-control-allow-headers"]).toLowerCase()).toContain("x-bridge-token");
    expect(String(res.headers["access-control-allow-methods"])).toContain("POST");
  });

  it("rejects a request whose Host is not localhost (DNS rebinding)", async () => {
    const port = await start();
    const res = await request(port, { path: "/health", headers: { Host: "evil.example:17777" } });
    expect(res.status).toBe(403);
  });
});

describe("POST /print", () => {
  it("rejects a body over 1 MB with 413", async () => {
    let called = false;
    const port = await start({ transports: fakeTransports({ NETWORK: async () => void (called = true) }) });
    const big = printBody({ type: "NETWORK", host: "127.0.0.1", port: 9100 }, Buffer.alloc(800 * 1024, 0x41));
    expect(Buffer.byteLength(big)).toBeGreaterThan(1024 * 1024);
    const res = await request(port, { method: "POST", path: "/print", headers: { ...auth, ...json }, body: big });
    expect(res.status).toBe(413);
    expect(called).toBe(false);
  });

  it("rejects invalid JSON / targets / data with 400", async () => {
    const port = await start();
    const send = (body: string) =>
      request(port, { method: "POST", path: "/print", headers: { ...auth, ...json }, body });
    expect((await send("{not json")).status).toBe(400);
    expect((await send(JSON.stringify({ target: { type: "FAX" }, data: "AA==" }))).status).toBe(400);
    expect((await send(printBody({ type: "NETWORK", host: "127.0.0.1", port: 70000 }, Buffer.from("x")))).status).toBe(400);
    expect((await send(printBody({ type: "WINDOWS", printerName: "" }, Buffer.from("x")))).status).toBe(400);
    expect((await send(printBody({ type: "WINDOWS", printerName: "bad\nname" }, Buffer.from("x")))).status).toBe(400);
    expect((await send(printBody({ type: "SERIAL", path: "COM3", baudRate: -1 }, Buffer.from("x")))).status).toBe(400);
    expect((await send(JSON.stringify({ target: { type: "NETWORK", host: "127.0.0.1", port: 9100 }, data: "" }))).status).toBe(400);
    expect((await send(JSON.stringify({ target: { type: "NETWORK", host: "127.0.0.1", port: 9100 }, data: "not base64!!" }))).status).toBe(400);
  });

  it("sends the exact bytes to a NETWORK printer (fake TCP server)", async () => {
    const received: Buffer[] = [];
    const done = new Promise<void>((resolve) => {
      const tcp = net.createServer((sock) => {
        sock.on("data", (c: Buffer) => received.push(c));
        sock.on("end", () => {
          sock.end();
          resolve();
        });
      });
      tcpServers.push(tcp);
      tcp.listen(0, "127.0.0.1");
    });
    await new Promise((r) => tcpServers[0]!.once("listening", r));
    const tcpPort = (tcpServers[0]!.address() as AddressInfo).port;

    const port = await start({ transports: fakeTransports({ NETWORK: createNetworkTransport() }) });
    const bytes = Buffer.from([0x1b, 0x40, 0x48, 0x69, 0x00, 0xff, 0x0a, 0x1d, 0x56, 0x00]);
    const res = await request(port, {
      method: "POST",
      path: "/print",
      headers: { ...auth, ...json, Origin: ORIGIN },
      body: printBody({ type: "NETWORK", host: "127.0.0.1", port: tcpPort }, bytes, "Receipt #1"),
    });
    await done;
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(res.headers["access-control-allow-origin"]).toBe(ORIGIN);
    expect(Buffer.concat(received).equals(bytes)).toBe(true);
  });

  it("passes the decoded bytes, target and job name to the transport", async () => {
    const calls: unknown[] = [];
    const port = await start({
      transports: fakeTransports({ WINDOWS: async (target, data, jobName) => void calls.push([target, data, jobName]) }),
    });
    const res = await request(port, {
      method: "POST",
      path: "/print",
      headers: { ...auth, ...json },
      body: printBody({ type: "WINDOWS", printerName: 'EPSON "Kitchen" 80mm' }, Buffer.from([1, 2, 3]), "Kitchen #7"),
    });
    expect(res.status).toBe(200);
    expect(calls).toEqual([[{ type: "WINDOWS", printerName: 'EPSON "Kitchen" 80mm' }, Buffer.from([1, 2, 3]), "Kitchen #7"]]);
  });

  it("runs two concurrent jobs for the same target one after the other", async () => {
    const events: string[] = [];
    const slow: Transport = async (_t, data) => {
      const id = data.toString();
      events.push(`start ${id}`);
      await sleep(150);
      events.push(`end ${id}`);
    };
    const port = await start({ transports: fakeTransports({ SERIAL: slow }) });
    const target = { type: "SERIAL", path: "COM5", baudRate: 9600 };
    const send = (id: string) =>
      request(port, { method: "POST", path: "/print", headers: { ...auth, ...json }, body: printBody(target, Buffer.from(id)) });
    const [a, b] = await Promise.all([send("A"), send("B")]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(events).toEqual(["start A", "end A", "start B", "end B"]);
  });

  it("runs jobs for different targets in parallel", async () => {
    const events: string[] = [];
    const slow: Transport = async (_t, data) => {
      const id = data.toString();
      events.push(`start ${id}`);
      await sleep(150);
      events.push(`end ${id}`);
    };
    const port = await start({ transports: fakeTransports({ SERIAL: slow }) });
    const send = (id: string, path: string) =>
      request(port, {
        method: "POST",
        path: "/print",
        headers: { ...auth, ...json },
        body: printBody({ type: "SERIAL", path, baudRate: 9600 }, Buffer.from(id)),
      });
    await Promise.all([send("A", "COM5"), send("B", "COM6")]);
    expect(events.slice(0, 2).sort()).toEqual(["start A", "start B"]);
  });

  it("RF5: a transport error returns 502 { ok:false, error } and the bridge keeps serving", async () => {
    const port = await start({
      transports: fakeTransports({
        WINDOWS: async () => {
          throw new Error('Printer "X" not found');
        },
      }),
    });
    const res = await request(port, {
      method: "POST",
      path: "/print",
      headers: { ...auth, ...json },
      body: printBody({ type: "WINDOWS", printerName: "X" }, Buffer.from("hi")),
    });
    expect(res.status).toBe(502);
    expect(res.json()).toEqual({ ok: false, error: 'Printer "X" not found' });

    const health = await request(port, { path: "/health" });
    expect(health.status).toBe(200);
    const again = await request(port, {
      method: "POST",
      path: "/print",
      headers: { ...auth, ...json },
      body: printBody({ type: "WINDOWS", printerName: "X" }, Buffer.from("hi")),
    });
    expect(again.status).toBe(502);
  });

  it("a job that hangs times out with 504 and the next job for that printer still runs", async () => {
    let n = 0;
    const port = await start({
      jobTimeoutMs: 200,
      transports: fakeTransports({
        NETWORK: (_t, _d, _j, signal) =>
          new Promise<void>((resolve, reject) => {
            n += 1;
            if (n > 1) return resolve();
            signal?.addEventListener("abort", () => reject(new Error("aborted")));
          }),
      }),
    });
    const send = () =>
      request(port, {
        method: "POST",
        path: "/print",
        headers: { ...auth, ...json },
        body: printBody({ type: "NETWORK", host: "127.0.0.1", port: 9100 }, Buffer.from("x")),
      });
    const first = await send();
    expect(first.status).toBe(504);
    expect((first.json() as { error: string }).error).toMatch(/timed out/i);
    const second = await send();
    expect(second.status).toBe(200);
  });
});

describe("abandoned jobs", () => {
  it("does not print a queued job whose client disconnected", async () => {
    const printed: string[] = [];
    const port = await start({
      transports: fakeTransports({
        SERIAL: async (_t, data) => {
          await sleep(300);
          printed.push(data.toString());
        },
      }),
    });
    const target = { type: "SERIAL", path: "COM5", baudRate: 9600 };
    const first = request(port, {
      method: "POST",
      path: "/print",
      headers: { ...auth, ...json },
      body: printBody(target, Buffer.from("A")),
    });
    await sleep(50);
    // Second job queues behind A; the client gives up while it waits.
    const abandoned = http.request({
      host: "127.0.0.1",
      port,
      method: "POST",
      path: "/print",
      headers: { ...auth, ...json },
    });
    abandoned.on("error", () => {});
    abandoned.end(printBody(target, Buffer.from("B")));
    await sleep(100);
    abandoned.destroy();

    expect((await first).status).toBe(200);
    await sleep(200);
    expect(printed).toEqual(["A"]);
    // The printer is still usable afterwards.
    const after = await request(port, {
      method: "POST",
      path: "/print",
      headers: { ...auth, ...json },
      body: printBody(target, Buffer.from("C")),
    });
    expect(after.status).toBe(200);
    expect(printed).toEqual(["A", "C"]);
  });

  it("rejects a job that waited too long for the printer with 503, without printing it", async () => {
    const printed: string[] = [];
    const port = await start({
      queueMaxWaitMs: 100,
      transports: fakeTransports({
        SERIAL: async (_t, data) => {
          await sleep(300);
          printed.push(data.toString());
        },
      }),
    });
    const target = { type: "SERIAL", path: "COM5", baudRate: 9600 };
    const send = (id: string) =>
      request(port, { method: "POST", path: "/print", headers: { ...auth, ...json }, body: printBody(target, Buffer.from(id)) });
    const [a, b] = await Promise.all([send("A"), send("B")]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(503);
    expect((b.json() as { error: string }).error).toMatch(/busy/);
    expect(printed).toEqual(["A"]);
  });
});

describe("logging", () => {
  it("logs job names and error texts on one line without control characters", async () => {
    const lines: string[] = [];
    const server = createServer({
      config,
      transports: fakeTransports({
        WINDOWS: async () => {
          throw new Error("Paper out\r\n[2026-01-01] printed FAKE LINE\u0007");
        },
      }),
      devices: async () => devicesFixture,
      log: (m) => lines.push(m),
    });
    servers.push(server);
    const port = await listen(server);
    await request(port, {
      method: "POST",
      path: "/print",
      headers: { ...auth, ...json },
      body: printBody({ type: "WINDOWS", printerName: "P" }, Buffer.from("x"), "Receipt\n[fake] injected\u001b"),
    });
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).not.toMatch(/[\u0000-\u001f\u007f]/);
    expect(lines.join()).toContain("Paper out | [2026-01-01] printed FAKE LINE");
  });
});

describe("routing", () => {
  it("unknown path -> 404, wrong method -> 405", async () => {
    const port = await start();
    expect((await request(port, { path: "/nope", headers: auth })).status).toBe(404);
    expect((await request(port, { method: "GET", path: "/print", headers: auth })).status).toBe(405);
  });
});
