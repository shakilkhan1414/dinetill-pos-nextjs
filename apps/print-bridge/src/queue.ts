import type { PrintTarget } from "./transports/types.js";

export class JobTimeoutError extends Error {
  constructor(ms: number) {
    super(`Print job timed out after ${ms / 1000} s`);
    this.name = "JobTimeoutError";
  }
}

/** The printer was busy with earlier jobs for too long; this job was not started. */
export class QueueWaitError extends Error {
  constructor(ms: number) {
    super(`Printer was busy with other jobs for more than ${ms / 1000} s - try again`);
    this.name = "QueueWaitError";
  }
}

/** One key per physical printer: jobs with the same key never overlap. */
export function targetKey(target: PrintTarget): string {
  switch (target.type) {
    case "WINDOWS":
      return `WINDOWS:${target.printerName.toLowerCase()}`;
    case "SERIAL":
      return `SERIAL:${target.path.toUpperCase()}`;
    case "NETWORK":
      return `NETWORK:${target.host.toLowerCase()}:${target.port}`;
  }
}

export interface Queue {
  run<T>(key: string, job: (signal: AbortSignal) => Promise<T>): Promise<T>;
  /** Number of keys with jobs queued or running. */
  size(): number;
}

/**
 * Per-key promise chain. Each job gets `timeoutMs`; on timeout its signal is
 * aborted and the caller gets a JobTimeoutError at once. The key stays
 * blocked until the timed-out job really settles (capped at `settleCapMs`)
 * so the next job never overlaps it on the same COM port / spooler. A job
 * that waited more than `maxWaitMs` to start is rejected with QueueWaitError
 * without running, so wait + run stays under the client's 20 s timeout.
 */
export function createQueue(options: { timeoutMs?: number; settleCapMs?: number; maxWaitMs?: number } = {}): Queue {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const settleCapMs = options.settleCapMs ?? 3_000;
  const maxWaitMs = options.maxWaitMs ?? 4_000;
  const tails = new Map<string, Promise<unknown>>();

  /** `result` settles at job end or timeout; `done` when the chain may move on. */
  function withTimeout<T>(job: (signal: AbortSignal) => Promise<T>): { result: Promise<T>; done: Promise<void> } {
    const ac = new AbortController();
    const jobPromise = Promise.resolve().then(() => job(ac.signal));
    const jobSettled = jobPromise.then(
      () => {},
      () => {},
    );
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const err = new JobTimeoutError(timeoutMs);
        ac.abort(err);
        reject(err);
      }, timeoutMs);
    });
    const result = Promise.race([jobPromise, timeout]).finally(() => clearTimeout(timer));
    const done = result.then(
      () => {},
      (err: unknown) => {
        if (!(err instanceof JobTimeoutError)) return;
        let cap: NodeJS.Timeout | undefined;
        return Promise.race([jobSettled, new Promise<void>((r) => (cap = setTimeout(r, settleCapMs)))]).finally(() =>
          clearTimeout(cap),
        );
      },
    );
    return { result, done };
  }

  return {
    run<T>(key: string, job: (signal: AbortSignal) => Promise<T>): Promise<T> {
      const prev = tails.get(key) ?? Promise.resolve();
      const queuedAt = Date.now();
      const started = prev.then(() => {
        // Callers (the POS) give up after ~20 s: a job that waited too long
        // would print after the cashier has already retried or used the browser.
        if (Date.now() - queuedAt > maxWaitMs) {
          return { result: Promise.reject(new QueueWaitError(maxWaitMs)) as Promise<T>, done: Promise.resolve() };
        }
        return withTimeout(job);
      });
      const result = started.then((s) => s.result);
      const tail = started.then((s) => s.done);
      tails.set(key, tail);
      void tail.then(() => {
        if (tails.get(key) === tail) tails.delete(key);
      });
      return result;
    },
    size: () => tails.size,
  };
}
