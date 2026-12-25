#!/usr/bin/env node
/**
 * Runs `next start` for apps/web and writes its output to a log file that is
 * rotated by size. Used by scripts/deploy/start.ps1 (one process tree per
 * installation; stop.ps1 finds it by this file's path).
 *
 *   node scripts/deploy/serve.mjs --cwd apps/web --log logs/web.log
 *        [--max-bytes 10485760] [--keep 5] -- start -p 3000 -H 0.0.0.0
 *
 * Everything after `--` is passed to the Next.js CLI. `--command <file>`
 * replaces the Next.js CLI with another Node script (used by tests).
 * Exit code = the child's exit code.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function parseArgs(argv) {
  const opts = { cwd: process.cwd(), log: "web.log", maxBytes: 10 * 1024 * 1024, keep: 5, command: null, rest: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      opts.rest = argv.slice(i + 1);
      break;
    }
    const v = argv[i + 1];
    if (a === "--cwd") opts.cwd = v;
    else if (a === "--log") opts.log = v;
    else if (a === "--max-bytes") opts.maxBytes = Number(v);
    else if (a === "--keep") opts.keep = Number(v);
    else if (a === "--command") opts.command = v;
    else throw new Error(`Unknown option ${a}`);
    i++;
  }
  if (!Number.isFinite(opts.maxBytes) || opts.maxBytes < 1024) throw new Error("--max-bytes must be at least 1024");
  if (!Number.isInteger(opts.keep) || opts.keep < 1 || opts.keep > 50) throw new Error("--keep must be 1-50");
  return opts;
}

/** web.log -> web.log.1 -> ... -> web.log.<keep>; the oldest is deleted. Throws on file-system errors. */
export function rotate(logPath, keep, fsi = fs) {
  const oldest = `${logPath}.${keep}`;
  if (fsi.existsSync(oldest)) fsi.rmSync(oldest, { force: true });
  for (let i = keep - 1; i >= 1; i--) {
    const from = `${logPath}.${i}`;
    if (fsi.existsSync(from)) fsi.renameSync(from, `${logPath}.${i + 1}`);
  }
  if (fsi.existsSync(logPath)) fsi.renameSync(logPath, `${logPath}.1`);
}

const ROTATE_RETRY_MS = 60_000;
const MAX_PARTIAL = 64 * 1024;

/**
 * Appends lines with a timestamp and rotates when the file passes maxBytes.
 * Never throws: the app must keep running when the log cannot be written
 * (file locked by an editor or antivirus = EBUSY/EPERM, disk full = ENOSPC).
 * - rotation fails -> copy-and-truncate; if that fails too, keep appending and
 *   retry rotation after a minute;
 * - a line that cannot be appended is dropped and counted; the next line that
 *   can be written is preceded by a note with the number of dropped lines.
 * `fsi` lets tests inject failing file-system calls.
 */
export function createLogWriter(logPath, maxBytes, keep, fsi = fs) {
  let size = 0;
  let dropped = 0;
  let rotateFailures = 0;
  let rotateBlockedUntil = 0;
  try {
    fsi.mkdirSync(path.dirname(logPath), { recursive: true });
    size = fsi.existsSync(logPath) ? fsi.statSync(logPath).size : 0;
  } catch {
    size = 0;
  }

  const tryRotate = () => {
    if (Date.now() < rotateBlockedUntil) return;
    try {
      rotate(logPath, keep, fsi);
      size = 0;
      return;
    } catch {
      rotateFailures++;
    }
    try {
      // The live file may be held open by another program: keep its name, copy it away and empty it.
      fsi.copyFileSync(logPath, `${logPath}.1`);
      fsi.truncateSync(logPath, 0);
      size = 0;
    } catch {
      rotateFailures++;
      rotateBlockedUntil = Date.now() + ROTATE_RETRY_MS;
    }
  };

  const append = (text) => {
    try {
      fsi.appendFileSync(logPath, text);
      size += Buffer.byteLength(text);
      return true;
    } catch {
      return false;
    }
  };

  if (size > maxBytes) tryRotate();

  const writeLine = (stream, line) => {
    try {
      const text = `${new Date().toISOString()} ${stream === "err" ? "ERR " : ""}${line}\n`;
      if (size + Buffer.byteLength(text) > maxBytes && size > 0) tryRotate();
      if (dropped > 0) {
        const note = `${new Date().toISOString()} [serve] ${dropped} log line(s) could not be written and were dropped\n`;
        if (append(note)) dropped = 0;
      }
      if (!append(text)) dropped++;
    } catch {
      dropped++;
    }
  };

  const partial = { out: "", err: "" };
  return {
    write(stream, chunk) {
      try {
        const text = partial[stream] + chunk.toString("utf8");
        const lines = text.split(/\r?\n/);
        partial[stream] = lines.pop() ?? "";
        if (partial[stream].length > MAX_PARTIAL) {
          lines.push(partial[stream]);
          partial[stream] = "";
        }
        for (const line of lines) writeLine(stream, line);
      } catch {
        dropped++;
      }
    },
    line(text) {
      writeLine("out", text);
    },
    flush() {
      for (const s of ["out", "err"]) {
        if (partial[s]) writeLine(s, partial[s]);
        partial[s] = "";
      }
    },
    stats() {
      return { dropped, rotateFailures };
    },
  };
}

function resolveNextBin(cwd) {
  const require = createRequire(path.join(path.resolve(cwd), "package.json"));
  return require.resolve("next/dist/bin/next");
}

export function main(argv) {
  const opts = parseArgs(argv);
  const cwd = path.resolve(opts.cwd);
  const log = createLogWriter(path.resolve(opts.log), opts.maxBytes, opts.keep);
  const script = opts.command ? path.resolve(opts.command) : resolveNextBin(cwd);
  log.line(`[serve] starting: node ${path.basename(script)} ${opts.rest.join(" ")} (cwd ${cwd}, pid ${process.pid})`);

  const child = spawn(process.execPath, [script, ...opts.rest], {
    cwd,
    env: { ...process.env, NODE_ENV: "production" },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  child.stdout.on("data", (c) => log.write("out", c));
  child.stderr.on("data", (c) => log.write("err", c));

  const stop = () => {
    if (child.exitCode === null) child.kill();
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  process.on("SIGBREAK", stop);

  child.on("error", (e) => {
    log.flush();
    log.line(`[serve] could not start: ${e.message}`);
    process.exitCode = 1;
  });
  child.on("exit", (code, signal) => {
    log.flush();
    log.line(`[serve] stopped (exit code ${code ?? "none"}${signal ? `, signal ${signal}` : ""})`);
    process.exitCode = code ?? 1;
  });
}

const samePath = (a, b) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
const invokedDirectly = Boolean(process.argv[1]) && samePath(path.resolve(process.argv[1]), fileURLToPath(import.meta.url));
if (invokedDirectly) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`serve.mjs: ${e.message}`);
    process.exit(2);
  }
}
