import net from "node:net";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createNetworkTransport } from "../src/transports/network.js";

let servers: net.Server[] = [];
const sockets = new Set<net.Socket>();
afterEach(async () => {
  for (const s of sockets) s.destroy();
  sockets.clear();
  await Promise.all(servers.map((s) => new Promise((r) => s.close(r))));
  servers = [];
});

function tcpServer(onSocket: (s: net.Socket) => void): Promise<number> {
  const server = net.createServer((s) => {
    sockets.add(s);
    onSocket(s);
  });
  servers.push(server);
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
}

describe("NETWORK transport", () => {
  it("writes the exact bytes and closes", async () => {
    const chunks: Buffer[] = [];
    let ended = false;
    const port = await tcpServer((s) => {
      s.on("data", (c: Buffer) => chunks.push(c));
      s.on("end", () => {
        ended = true;
        s.end();
      });
    });
    const data = Buffer.alloc(64 * 1024).map((_, i) => i % 256);
    await createNetworkTransport()({ type: "NETWORK", host: "127.0.0.1", port }, Buffer.from(data), "j");
    expect(ended).toBe(true);
    expect(Buffer.concat(chunks).equals(Buffer.from(data))).toBe(true);
  });

  it("resolves even if the printer never closes its side", async () => {
    const port = await tcpServer((s) => s.resume());
    const t0 = Date.now();
    await createNetworkTransport({ closeGraceMs: 100 })({ type: "NETWORK", host: "127.0.0.1", port }, Buffer.from("x"), "j");
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it("gives a friendly error when nothing listens on the port", async () => {
    const port = await tcpServer(() => {});
    await new Promise((r) => servers.pop()!.close(r));
    await expect(
      createNetworkTransport()({ type: "NETWORK", host: "127.0.0.1", port }, Buffer.from("x"), "j"),
    ).rejects.toThrow(`Printer at 127.0.0.1:${port} refused the connection`);
  });

  it("gives up after the connect timeout", async () => {
    // 10.255.255.1 is non-routable: the connect either hangs (-> our timeout) or fails fast.
    const t0 = Date.now();
    await expect(
      createNetworkTransport({ connectTimeoutMs: 300 })({ type: "NETWORK", host: "10.255.255.1", port: 9100 }, Buffer.from("x"), "j"),
    ).rejects.toThrow(/10\.255\.255\.1:9100/);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it("stops when the job is aborted", async () => {
    const port = await tcpServer((s) => s.pause());
    const ac = new AbortController();
    const p = createNetworkTransport({ closeGraceMs: 10_000 })(
      { type: "NETWORK", host: "127.0.0.1", port },
      Buffer.from("x"),
      "j",
      ac.signal,
    );
    setTimeout(() => ac.abort(new Error("Print job timed out")), 100);
    await expect(p).rejects.toThrow(/timed out/);
  });
});
