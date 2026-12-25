import { describe, expect, it } from "vitest";
import { createSerialTransport, type SerialPortLike } from "../src/transports/serial.js";

type Cb = (err?: Error | null) => void;

function fakePortClass(opts: { openError?: string; writeError?: string } = {}) {
  const log: string[] = [];
  const written: Buffer[] = [];
  class FakePort implements SerialPortLike {
    isOpen = false;
    constructor(public options: { path: string; baudRate: number; autoOpen: boolean }) {
      log.push(`new ${options.path}@${options.baudRate} autoOpen=${options.autoOpen}`);
    }
    open(cb: Cb) {
      log.push("open");
      setImmediate(() => {
        if (opts.openError) return cb(new Error(opts.openError));
        this.isOpen = true;
        cb(null);
      });
    }
    write(data: Buffer, cb: Cb) {
      log.push("write");
      written.push(data);
      setImmediate(() => cb(opts.writeError ? new Error(opts.writeError) : null));
      return true;
    }
    drain(cb: Cb) {
      log.push("drain");
      setImmediate(() => cb(null));
    }
    close(cb: Cb) {
      log.push("close");
      this.isOpen = false;
      setImmediate(() => cb(null));
    }
  }
  return { FakePort, log, written };
}

describe("SERIAL transport", () => {
  it("opens, writes, drains and closes", async () => {
    const { FakePort, log, written } = fakePortClass();
    const transport = createSerialTransport({ SerialPort: FakePort });
    await transport({ type: "SERIAL", path: "COM5", baudRate: 9600 }, Buffer.from([1, 2, 3]), "job");
    expect(log).toEqual(["new COM5@9600 autoOpen=false", "open", "write", "drain", "close"]);
    expect(Buffer.concat(written).equals(Buffer.from([1, 2, 3]))).toBe(true);
  });

  it("maps 'Access denied' (port in use) to a friendly message", async () => {
    const { FakePort } = fakePortClass({ openError: "Opening COM5: Access denied" });
    const transport = createSerialTransport({ SerialPort: FakePort });
    await expect(transport({ type: "SERIAL", path: "COM5", baudRate: 9600 }, Buffer.from("x"), "j")).rejects.toThrow(
      /COM5 is busy/,
    );
  });

  it("maps 'File not found' to a friendly message", async () => {
    const { FakePort } = fakePortClass({ openError: "Opening COM9: File not found" });
    const transport = createSerialTransport({ SerialPort: FakePort });
    await expect(transport({ type: "SERIAL", path: "COM9", baudRate: 9600 }, Buffer.from("x"), "j")).rejects.toThrow(
      /COM9 was not found/,
    );
  });

  it("releases the port if the job is aborted while open() is pending", async () => {
    const { FakePort, log } = fakePortClass();
    const transport = createSerialTransport({ SerialPort: FakePort });
    const ac = new AbortController();
    const p = transport({ type: "SERIAL", path: "COM5", baudRate: 9600 }, Buffer.from("x"), "j", ac.signal);
    ac.abort(new Error("Print job timed out after 15 s"));
    await expect(p).rejects.toThrow("timed out");
    expect(log).not.toContain("write");
    expect(log[log.length - 1]).toBe("close");
  });

  it("closes the port when the write fails", async () => {
    const { FakePort, log } = fakePortClass({ writeError: "Writing to COM port (WriteFileEx): The semaphore timeout period has expired." });
    const transport = createSerialTransport({ SerialPort: FakePort });
    await expect(transport({ type: "SERIAL", path: "COM5", baudRate: 9600 }, Buffer.from("x"), "j")).rejects.toThrow(
      /COM5/,
    );
    expect(log).toContain("close");
  });
});
