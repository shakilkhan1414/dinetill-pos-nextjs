import { describe, expect, it } from "vitest";
import { createQueue, QueueWaitError, targetKey } from "../src/queue.js";
import { sleep } from "./helpers.js";

describe("queue", () => {
  it("serialises jobs with the same key and keeps going after a failure", async () => {
    const q = createQueue({ timeoutMs: 1000 });
    const events: string[] = [];
    const job = (id: string, fail = false) => async () => {
      events.push(`start ${id}`);
      await sleep(30);
      events.push(`end ${id}`);
      if (fail) throw new Error(`boom ${id}`);
    };
    const results = await Promise.allSettled([q.run("k", job("A", true)), q.run("k", job("B")), q.run("k", job("C"))]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "fulfilled", "fulfilled"]);
    expect(events).toEqual(["start A", "end A", "start B", "end B", "start C", "end C"]);
    expect(q.size()).toBe(0);
  });

  it("times out a hung job, aborts its signal, and the next job runs", async () => {
    const q = createQueue({ timeoutMs: 100, settleCapMs: 100 });
    let aborted = false;
    const hung = q.run("k", (signal) => {
      signal.addEventListener("abort", () => (aborted = true));
      return new Promise<void>(() => {});
    });
    const next = q.run("k", async () => "ok");
    await expect(hung).rejects.toThrow("Print job timed out after 0.1 s");
    expect(aborted).toBe(true);
    await expect(next).resolves.toBe("ok");
  });

  it("builds case-insensitive keys per printer", () => {
    expect(targetKey({ type: "WINDOWS", printerName: "EPSON" })).toBe(targetKey({ type: "WINDOWS", printerName: "epson" }));
    expect(targetKey({ type: "SERIAL", path: "com5", baudRate: 9600 })).toBe(targetKey({ type: "SERIAL", path: "COM5", baudRate: 19200 }));
    expect(targetKey({ type: "NETWORK", host: "192.168.1.50", port: 9100 })).not.toBe(
      targetKey({ type: "NETWORK", host: "192.168.1.50", port: 9101 }),
    );
  });

  it("after a timeout keeps the key blocked until the old job settles", async () => {
    const q = createQueue({ timeoutMs: 100, settleCapMs: 2000 });
    const events: string[] = [];
    const slow = q.run("k", async () => {
      // ignores the abort signal, finishes 150 ms after the timeout
      await sleep(250);
      events.push("old job finished");
    });
    const next = q.run("k", async () => void events.push("next job started"));
    await expect(slow).rejects.toThrow("timed out");
    await next;
    expect(events).toEqual(["old job finished", "next job started"]);
  });

  it("after a timeout waits at most settleCapMs for a job that never settles", async () => {
    const q = createQueue({ timeoutMs: 50, settleCapMs: 200 });
    const hung = q.run("k", () => new Promise<void>(() => {}));
    const t0 = Date.now();
    await expect(hung).rejects.toThrow("timed out");
    await q.run("k", async () => {});
    const waited = Date.now() - t0;
    expect(waited).toBeGreaterThanOrEqual(150);
    expect(waited).toBeLessThan(1500);
  });

  it("rejects a job that waited longer than maxWaitMs, without running it", async () => {
    const q = createQueue({ timeoutMs: 1000, maxWaitMs: 100 });
    let ran = false;
    const first = q.run("k", () => sleep(250));
    const late = q.run("k", async () => void (ran = true));
    await first;
    await expect(late).rejects.toBeInstanceOf(QueueWaitError);
    expect(ran).toBe(false);
    // A fresh job afterwards runs normally.
    await expect(q.run("k", async () => "ok")).resolves.toBe("ok");
  });
});
