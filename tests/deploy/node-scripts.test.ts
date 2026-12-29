import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// Repository scripts (plain ESM JavaScript, no type declarations).
import { createLogWriter, parseArgs, rotate } from "../../scripts/deploy/serve.mjs";

const REPO = path.resolve(import.meta.dirname, "../..");

let tmp = "";
beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dt-node-scripts-"));
});
afterAll(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

describe("scripts/deploy/serve.mjs", () => {
  it("parses options and rejects silly values", () => {
    expect(parseArgs(["--cwd", "x", "--log", "l", "--", "start", "-p", "3000"])).toMatchObject({ cwd: "x", log: "l", rest: ["start", "-p", "3000"] });
    expect(() => parseArgs(["--max-bytes", "10"])).toThrow();
    expect(() => parseArgs(["--bogus", "1"])).toThrow();
  });

  it("rotates web.log -> web.log.1 ... keeping at most `keep` old files", () => {
    const dir = path.join(tmp, "rot");
    fs.mkdirSync(dir);
    const log = path.join(dir, "web.log");
    for (let i = 0; i < 4; i++) {
      fs.writeFileSync(log, `gen${i}`);
      rotate(log, 2);
    }
    expect(fs.readdirSync(dir).sort()).toEqual(["web.log.1", "web.log.2"]);
    expect(fs.readFileSync(log + ".1", "utf8")).toBe("gen3");
    expect(fs.readFileSync(log + ".2", "utf8")).toBe("gen2");
  });

  it("timestamps lines and rotates when the size limit is passed", () => {
    const dir = path.join(tmp, "writer");
    const log = path.join(dir, "web.log");
    const w = createLogWriter(log, 1024, 3);
    for (let i = 0; i < 60; i++) w.write("out", Buffer.from(`line ${i}\n`));
    w.write("err", Buffer.from("partial"));
    w.flush();
    const files = fs.readdirSync(dir).sort();
    expect(files[0]).toBe("web.log");
    expect(files.length).toBeGreaterThan(1);
    expect(files.length).toBeLessThanOrEqual(4);
    for (const f of files) expect(fs.statSync(path.join(dir, f)).size).toBeLessThanOrEqual(1024);
    const last = fs.readFileSync(log, "utf8").trim().split("\n");
    expect(last.at(-1)).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z ERR partial$/);
  });

  it("runs a child, logs its output and passes its exit code through", () => {
    const dir = path.join(tmp, "serve-run");
    fs.mkdirSync(dir);
    const child = path.join(dir, "child.mjs");
    fs.writeFileSync(child, "console.log('hello ' + process.argv.slice(2).join(' ')); console.error('oops'); process.exit(3);");
    const log = path.join(dir, "logs", "web.log");
    const r = spawnSync(process.execPath, [path.join(REPO, "scripts/deploy/serve.mjs"), "--cwd", dir, "--log", log, "--command", child, "--", "start", "-p", "1"], {
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(r.status).toBe(3);
    const text = fs.readFileSync(log, "utf8");
    expect(text).toMatch(/\[serve\] starting/);
    expect(text).toMatch(/Z hello start -p 1\n/);
    expect(text).toMatch(/Z ERR oops\n/);
    expect(text).toMatch(/\[serve\] stopped \(exit code 3\)/);
  });
});

describe("scripts/deploy/serve.mjs survives log-file failures", () => {
  const fail = (code: string) => () => {
    throw Object.assign(new Error(code), { code });
  };

  it("keeps appending when rotation and copy-and-truncate both fail (file locked)", () => {
    const dir = path.join(tmp, "locked");
    const log = path.join(dir, "web.log");
    const shim = { ...fs, renameSync: fail("EBUSY"), copyFileSync: fail("EBUSY") };
    const w = createLogWriter(log, 1024, 3, shim);
    expect(() => {
      for (let i = 0; i < 100; i++) w.write("out", Buffer.from(`line ${i}\n`));
    }).not.toThrow();
    expect(w.stats().rotateFailures).toBeGreaterThan(0);
    expect(w.stats().dropped).toBe(0);
    expect(fs.readFileSync(log, "utf8")).toContain("line 99");
  });

  it("falls back to copy-and-truncate when the rename fails", () => {
    const dir = path.join(tmp, "copytrunc");
    const log = path.join(dir, "web.log");
    const w = createLogWriter(log, 1024, 3, { ...fs, renameSync: fail("EPERM") });
    for (let i = 0; i < 60; i++) w.write("out", Buffer.from(`line ${i}\n`));
    expect(fs.existsSync(log + ".1")).toBe(true);
    expect(fs.statSync(log).size).toBeLessThanOrEqual(1024);
  });

  it("drops lines while the disk is full and notes how many when it can write again", () => {
    const dir = path.join(tmp, "full");
    const log = path.join(dir, "web.log");
    let full = true;
    const shim = {
      ...fs,
      appendFileSync: (...args: Parameters<typeof fs.appendFileSync>) => {
        if (full) throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
        return fs.appendFileSync(...args);
      },
    };
    const w = createLogWriter(log, 1024 * 1024, 3, shim);
    expect(() => w.write("err", Buffer.from("a\nb\nc\n"))).not.toThrow();
    expect(w.stats().dropped).toBe(3);
    full = false;
    w.write("out", Buffer.from("back\n"));
    const text = fs.readFileSync(log, "utf8");
    expect(text).toMatch(/\[serve\] 3 log line\(s\) could not be written/);
    expect(text).toMatch(/Z back\n$/);
    expect(w.stats().dropped).toBe(0);
  });

  it("an unwritable web.log (here: a folder with that name) does not stop the wrapper or its child", () => {
    const dir = path.join(tmp, "unwritable");
    const log = path.join(dir, "logs", "web.log");
    fs.mkdirSync(log, { recursive: true }); // every append fails (EISDIR); the old code crashed here
    const child = path.join(dir, "child.mjs");
    fs.writeFileSync(child, "for (let i = 0; i < 300; i++) console.log('line ' + i); console.error('oops'); setTimeout(() => process.exit(0), 200);");
    const r = spawnSync(process.execPath, [path.join(REPO, "scripts/deploy/serve.mjs"), "--cwd", dir, "--log", log, "--command", child], {
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(r.stderr).not.toMatch(/EISDIR|Error/);
    expect(r.status).toBe(0); // the child's own exit code: the wrapper kept running until the child ended
  });
});
