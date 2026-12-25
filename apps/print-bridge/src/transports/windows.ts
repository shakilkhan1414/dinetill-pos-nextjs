import { execFile as nodeExecFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Transport, WindowsTarget } from "./types.js";

/** Same shape as child_process.execFile(file, args, options, callback). */
export type ExecFileLike = (
  file: string,
  args: readonly string[],
  options: { windowsHide?: boolean; timeout?: number; signal?: AbortSignal; shell?: false; encoding: "utf8" },
  callback: (error: (Error & { code?: number | string | null; killed?: boolean }) | null, stdout: string, stderr: string) => void,
) => void;

export interface WindowsOptions {
  execFile?: ExecFileLike;
  /** Absolute path to scripts/raw-print.ps1. */
  scriptPath?: string;
  /** Kill PowerShell if it runs longer than this. */
  timeoutMs?: number;
}

/** scripts/ sits two levels above both src/transports/ and dist/transports/. */
export const defaultScriptPath = fileURLToPath(new URL("../../scripts/raw-print.ps1", import.meta.url));

/** Control characters would break the spooler document name; strip them. */
export function cleanDocName(jobName: string): string {
  const cleaned = jobName.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 120);
  return cleaned.trim() === "" ? "Momobucks" : cleaned;
}

export function createWindowsTransport(options: WindowsOptions = {}): Transport<WindowsTarget> {
  const execFile = options.execFile ?? (nodeExecFile as unknown as ExecFileLike);
  const scriptPath = options.scriptPath ?? defaultScriptPath;
  const timeoutMs = options.timeoutMs ?? 15_000;

  return async (target, data, jobName, signal) => {
    const tmp = path.join(os.tmpdir(), `momobucks-print-${randomBytes(8).toString("hex")}.bin`);
    await fs.writeFile(tmp, data, { mode: 0o600 });
    try {
      // Every value is its own argv element and bound with "-Name:value" so it
      // is never re-parsed by a shell and a value starting with "-" can never be
      // mistaken for a parameter name.
      const args = [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        scriptPath,
        `-PrinterName:${target.printerName}`,
        `-Path:${tmp}`,
        `-DocName:${cleanDocName(jobName)}`,
      ];
      await new Promise<void>((resolve, reject) => {
        execFile(
          "powershell.exe",
          args,
          { windowsHide: true, timeout: timeoutMs, signal, shell: false, encoding: "utf8" },
          (error, _stdout, stderr) => {
            if (!error) return resolve();
            if (signal?.aborted && signal.reason instanceof Error) return reject(signal.reason);
            const text = String(stderr ?? "").trim().split(/\r?\n/)[0]?.trim();
            if (error.killed) return reject(new Error(`Printing to "${target.printerName}" took too long and was stopped`));
            reject(new Error(text || `Printing to "${target.printerName}" failed (${error.message})`));
          },
        );
      });
    } finally {
      await fs.rm(tmp, { force: true }).catch(() => {});
    }
  };
}
