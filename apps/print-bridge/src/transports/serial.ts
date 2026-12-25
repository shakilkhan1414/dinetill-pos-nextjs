import type { SerialTarget, Transport } from "./types.js";

type Cb = (err?: Error | null) => void;

/** The subset of `serialport`'s SerialPort we use (injectable for tests). */
export interface SerialPortLike {
  readonly isOpen: boolean;
  open(cb: Cb): void;
  write(data: Buffer, cb: Cb): boolean;
  drain(cb: Cb): void;
  close(cb: Cb): void;
}

export type SerialPortCtor = new (options: { path: string; baudRate: number; autoOpen: boolean }) => SerialPortLike;

export function friendlySerialError(err: unknown, path: string): Error {
  const msg = err instanceof Error ? err.message : String(err);
  if (/access (is )?denied|busy|resource busy|in use/i.test(msg)) {
    return new Error(
      `${path} is busy - another program is using it, or the Bluetooth printer is still connecting. Close other apps and try again.`,
    );
  }
  if (/file not found|cannot find|no such file|ENOENT|not found/i.test(msg)) {
    return new Error(`${path} was not found - is the printer paired and switched on?`);
  }
  if (/semaphore timeout|timed? ?out/i.test(msg)) {
    return new Error(`${path} did not respond - is the Bluetooth printer switched on and in range?`);
  }
  return new Error(`${path}: ${msg}`);
}

function step(fn: (cb: Cb) => void): Promise<void> {
  return new Promise((resolve, reject) => fn((err) => (err ? reject(err) : resolve())));
}

async function loadSerialPort(): Promise<SerialPortCtor> {
  const mod = await import("serialport");
  return mod.SerialPort as unknown as SerialPortCtor;
}

export function createSerialTransport(deps: { SerialPort?: SerialPortCtor } = {}): Transport<SerialTarget> {
  return async (target, data, _jobName, signal) => {
    const Ctor = deps.SerialPort ?? (await loadSerialPort());
    const port = new Ctor({ path: target.path, baudRate: target.baudRate, autoOpen: false });
    const closeQuietly = () =>
      new Promise<void>((resolve) => {
        if (!port.isOpen) return resolve();
        port.close(() => resolve());
      });
    const onAbort = () => void closeQuietly();
    signal?.addEventListener("abort", onAbort, { once: true });
    // If the job timed out while a step was pending (e.g. open() on a
    // Bluetooth port can take seconds), stop and release the port.
    const checkAborted = () => {
      if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error("Print job cancelled");
    };
    try {
      await step((cb) => port.open(cb));
      checkAborted();
      await step((cb) => port.write(data, cb));
      checkAborted();
      await step((cb) => port.drain(cb));
      checkAborted();
      await step((cb) => port.close(cb));
    } catch (err) {
      await closeQuietly();
      if (signal?.aborted && signal.reason instanceof Error) throw signal.reason;
      throw friendlySerialError(err, target.path);
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  };
}
