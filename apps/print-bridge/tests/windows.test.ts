import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createWindowsTransport, type ExecFileLike } from "../src/transports/windows.js";

interface Call {
  file: string;
  args: readonly string[];
  options: Record<string, unknown>;
  fileBytes: Buffer | null;
}

function mockExecFile(result: { code?: number; stderr?: string } = {}) {
  const calls: Call[] = [];
  const execFile: ExecFileLike = (file, args, options, callback) => {
    const pathIndex = args.findIndex((a) => a.startsWith("-Path:"));
    const tmp = args[pathIndex]!.slice("-Path:".length);
    calls.push({ file, args, options: options as Record<string, unknown>, fileBytes: fs.readFileSync(tmp) });
    setImmediate(() => {
      if (result.code) {
        const err = Object.assign(new Error("Command failed"), { code: result.code });
        callback(err, "", result.stderr ?? "");
      } else {
        callback(null, "", "");
      }
    });
  };
  return { execFile, calls };
}

const scriptPath = "C:\\Program Files\\Momobucks Print Bridge\\scripts\\raw-print.ps1";

describe("WINDOWS transport", () => {
  it("passes a printer name with spaces and quotes as one argument, never through a shell", async () => {
    const { execFile, calls } = mockExecFile();
    const transport = createWindowsTransport({ execFile, scriptPath });
    const name = `EPSON TM-T20II "Kitchen" it's & $(whoami) ; del *`;
    const bytes = Buffer.from([0x1b, 0x40, 0x41, 0x0a]);

    await transport({ type: "WINDOWS", printerName: name }, bytes, `Receipt "INV-1"`);

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.file).toBe("powershell.exe");
    expect(call.options.shell).toBeFalsy();
    expect(call.options.windowsHide).toBe(true);
    // The whole name is a single argv element (colon-bound so a name starting with "-" is never a parameter name).
    expect(call.args).toContain(`-PrinterName:${name}`);
    expect(call.args).toContain(`-DocName:Receipt "INV-1"`);
    expect(call.args.slice(0, 7)).toEqual([
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      scriptPath,
      `-PrinterName:${name}`,
    ]);
    // No element was split on spaces.
    expect(call.args.filter((a) => a.includes("Kitchen"))).toHaveLength(1);
    // Bytes went to the temp file exactly.
    expect(call.fileBytes!.equals(bytes)).toBe(true);
  });

  it("deletes the temp file after printing", async () => {
    const { execFile, calls } = mockExecFile();
    const transport = createWindowsTransport({ execFile, scriptPath });
    await transport({ type: "WINDOWS", printerName: "P" }, Buffer.from("x"), "job");
    const tmp = calls[0]!.args.find((a) => a.startsWith("-Path:"))!.slice(6);
    expect(path.dirname(tmp)).toBe(path.resolve(os.tmpdir()));
    expect(fs.existsSync(tmp)).toBe(false);
  });

  it("rejects with the script's error text on non-zero exit and still deletes the temp file", async () => {
    const { execFile, calls } = mockExecFile({ code: 2, stderr: 'Printer "X" not found\r\n' });
    const transport = createWindowsTransport({ execFile, scriptPath });
    await expect(transport({ type: "WINDOWS", printerName: "X" }, Buffer.from("x"), "job")).rejects.toThrow(
      'Printer "X" not found',
    );
    const tmp = calls[0]!.args.find((a) => a.startsWith("-Path:"))!.slice(6);
    expect(fs.existsSync(tmp)).toBe(false);
  });

  it("strips control characters from the job name", async () => {
    const { execFile, calls } = mockExecFile();
    const transport = createWindowsTransport({ execFile, scriptPath });
    await transport({ type: "WINDOWS", printerName: "P" }, Buffer.from("x"), "a\r\nb\u0000c");
    expect(calls[0]!.args).toContain("-DocName:a  b c");
  });
});
