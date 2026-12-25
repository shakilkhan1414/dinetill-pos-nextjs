import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// Repository scripts (plain ESM JavaScript, no type declarations).
import { checkFile, docFiles, headingAnchors } from "../../../../scripts/check-docs.mjs";
import { generate } from "../../../../scripts/gen-api-docs.mjs";
import { collectDeps } from "../../../../scripts/bridge/stage-bridge.mjs";
import { createLogWriter, parseArgs, rotate } from "../../../../scripts/deploy/serve.mjs";

const REPO = path.resolve(import.meta.dirname, "../../../..");
const WEB_SRC = path.join(REPO, "apps/web/src");

let tmp = "";
beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mb-node-scripts-"));
});
afterAll(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** File names from a zip's central directory. */
function zipEntryNames(buf: Buffer): string[] {
  const names: string[] = [];
  for (let i = buf.indexOf("PK\x01\x02", 0, "latin1"); i >= 0; i = buf.indexOf("PK\x01\x02", i + 4, "latin1")) {
    const len = buf.readUInt16LE(i + 28);
    names.push(buf.toString("utf8", i + 46, i + 46 + len));
  }
  return names;
}

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "generated" ? [] : walk(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe("scripts/gen-api-docs.mjs", () => {
  it("is deterministic and documents every action and route file with no unknown access", () => {
    const a = generate(REPO);
    const b = generate(REPO);
    expect(a.markdown).toBe(b.markdown);
    expect(a.model.problems).toEqual([]);
    expect(a.markdown).not.toMatch(/UNKNOWN/);

    const files = walk(WEB_SRC);
    const actionFiles = files.filter((f) => /^\s*["']use server["']/.test(fs.readFileSync(f, "utf8")));
    const routeFiles = files.filter((f) => /[\\/]app[\\/].*[\\/]route\.ts$/.test(f));
    expect(actionFiles.length).toBeGreaterThan(10);
    expect(routeFiles.length).toBeGreaterThan(5);
    for (const f of [...actionFiles, ...routeFiles]) {
      const rel = path.relative(WEB_SRC, f).split(path.sep).join("/");
      expect(a.markdown, rel).toContain(rel.startsWith("app/api") || rel.startsWith("app/media") ? urlOf(rel) : `apps/web/src/${rel}`);
    }
    // Every exported action function appears in the table.
    for (const f of actionFiles) {
      for (const m of fs.readFileSync(f, "utf8").matchAll(/^export async function (\w+)/gm)) expect(a.markdown).toContain(`| \`${m[1]}\` |`);
    }
    expect(a.markdown).toContain("| GET | `/api/health` | public (no sign-in) |");
    expect(a.markdown).toContain("| `refundOrderAction` | `orders.refund` |");
  }, 30_000); // scans the whole source tree twice: slow when the machine is busy

  it("docs/API.md in the repository is up to date", () => {
    const current = fs.readFileSync(path.join(REPO, "docs/API.md"), "utf8").replace(/\r\n/g, "\n");
    expect(current).toBe(generate(REPO).markdown);
  });
});

function urlOf(rel: string) {
  return "/" + rel.split("/").slice(1, -1).filter((s) => !/^\(.*\)$/.test(s)).join("/");
}

describe("scripts/check-docs.mjs", () => {
  it("the repository documentation has no broken links, paths or npm scripts", () => {
    const files = docFiles(REPO);
    expect(files.map((f: string) => path.relative(REPO, f).split(path.sep).join("/"))).toEqual(
      expect.arrayContaining(["README.md", "docs/INSTALLATION.md", "docs/DEPLOYMENT.md", "docs/OPERATIONS.md", "docs/API.md", "docs/ARCHITECTURE.md", "docs/TROUBLESHOOTING.md"]),
    );
    expect(files.flatMap((f: string) => checkFile(f, REPO))).toEqual([]);
  });

  it("reports broken links, missing anchors, missing paths and unknown npm scripts", () => {
    const docs = path.join(tmp, "docs");
    fs.mkdirSync(docs, { recursive: true });
    fs.writeFileSync(path.join(docs, "B.md"), "# Real heading\n");
    fs.writeFileSync(path.join(tmp, "package.json"), JSON.stringify({ scripts: { build: "x" } }));
    fs.mkdirSync(path.join(tmp, "scripts"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "scripts/ok.ps1"), "");
    const a = path.join(docs, "A.md");
    fs.writeFileSync(
      a,
      [
        "# Title",
        "[ok](B.md#real-heading) [self](#title) [web](https://example.com)",
        "[missing](C.md) [bad anchor](B.md#nope)",
        "Run `scripts\\ok.ps1` then `scripts\\missing.ps1`, keep `apps/web/.env`.",
        "npm run build && npm run nothere",
      ].join("\n"),
    );
    const problems = checkFile(a, tmp);
    expect(problems).toHaveLength(4);
    expect(problems.join("\n")).toMatch(/broken link C\.md/);
    expect(problems.join("\n")).toMatch(/#nope/);
    expect(problems.join("\n")).toMatch(/scripts\\missing\.ps1/);
    expect(problems.join("\n")).toMatch(/"nothere"/);
  });

  it("builds GitHub-style anchors", () => {
    const anchors = headingAnchors("# Step 3: Create the `momobucks` user\n## What to do if it goes wrong\n## What to do if it goes wrong\n");
    expect([...anchors]).toEqual(["step-3-create-the-momobucks-user", "what-to-do-if-it-goes-wrong", "what-to-do-if-it-goes-wrong-1"]);
  });
});

describe("scripts/bridge/stage-bridge.mjs", () => {
  it("collects the bridge's production dependencies only, keeping nested versions apart", () => {
    const deps = collectDeps(path.join(REPO, "apps/print-bridge"), REPO);
    const rels = deps.map((d: { rel: string }) => d.rel);
    expect(rels).toContain("serialport");
    expect(rels).toContain("@serialport/bindings-cpp");
    expect(rels).toContain("node-gyp-build");
    for (const dev of ["typescript", "vitest", "eslint", "tsx", "@types/node"]) expect(rels).not.toContain(dev);
    expect(new Set(rels).size).toBe(rels.length);
  });

  it.runIf(process.platform === "win32" && fs.existsSync(path.join(REPO, "apps/print-bridge/dist/index.js")))(
    "package-bridge.ps1 builds a zip in the given folder only",
    () => {
      const out = path.join(tmp, "bridge-out");
      const r = spawnSync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(REPO, "scripts/bridge/package-bridge.ps1"), "-SkipBuild", "-OutDir", out],
        { encoding: "utf8", timeout: 120_000, windowsHide: true },
      );
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(fs.readdirSync(out)).toEqual(["momobucks-print-bridge.zip"]);
      const names = zipEntryNames(fs.readFileSync(path.join(out, "momobucks-print-bridge.zip")));
      for (const entry of ["print-bridge/dist/index.js", "print-bridge/node_modules/serialport/package.json", "print-bridge/scripts/install-task.ps1", "install-bridge.ps1", "INSTALL.txt"]) {
        expect(names).toContain(entry);
      }
      expect(names.filter((n) => n.includes("\\"))).toEqual([]); // forward slashes only
      expect(names.filter((n) => n.endsWith(".map"))).toEqual([]); // no source maps
      expect(fs.existsSync(path.join(REPO, "dist-bridge"))).toBe(false);
    },
    120_000,
  );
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
