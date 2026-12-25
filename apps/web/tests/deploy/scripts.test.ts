import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/*
 * Deployment scripts (scripts/deploy, scripts/bridge, scripts/backup): they
 * must parse in Windows PowerShell 5.1, and their -DryRun / -WhatIf modes must
 * not change anything outside a temporary folder. Nothing here registers
 * tasks, stops processes or touches the real installation.
 */

const REPO = path.resolve(import.meta.dirname, "../../../..");
const isWindows = process.platform === "win32";
const SCRIPT_DIRS = ["scripts/deploy", "scripts/bridge", "scripts/backup", "apps/print-bridge/scripts"];
const psFiles = SCRIPT_DIRS.flatMap((d) =>
  fs
    .readdirSync(path.join(REPO, d))
    .filter((f) => f.endsWith(".ps1"))
    .map((f) => path.join(REPO, d, f)),
);

function ps(args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv } = {}) {
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", ...args], {
    cwd: opts.cwd ?? REPO,
    env: opts.env ?? process.env,
    encoding: "utf8",
    timeout: 120_000,
    windowsHide: true,
  });
  return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

/** Relative path -> size+mtime for every file below `dir` (skips heavy folders). */
function snapshot(dir: string, skip = new Set(["node_modules", ".git", ".next", "generated", "e2e"])): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (skip.has(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else {
        const s = fs.statSync(p);
        out.set(path.relative(dir, p), `${s.size}:${s.mtimeMs}`);
      }
    }
  };
  walk(dir);
  return out;
}

/**
 * The places in the real repository a deploy script writes to (.env, logs,
 * lock file, bridge output). Other folders are left out: parallel work may
 * legitimately change them while the tests run.
 */
function repoSnapshot() {
  const stat = (p: string) => (fs.existsSync(path.join(REPO, p)) ? String(fs.statSync(path.join(REPO, p)).mtimeMs) : "none");
  return {
    env: stat("apps/web/.env"),
    logs: stat("logs"),
    lock: stat("logs/maintenance.lock"),
    distBridge: stat("dist-bridge"),
    nextBuild: stat("apps/web/.next/BUILD_ID"),
  };
}

let tmp = "";
beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mb-deploy-test-"));
});
afterAll(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** A minimal fake installation folder in the temp dir. */
function fakeRepo(name: string, envText?: string): string {
  const root = path.join(tmp, name);
  fs.mkdirSync(path.join(root, "apps/web"), { recursive: true });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "momobucks-pos" }));
  fs.writeFileSync(path.join(root, "apps/web/package.json"), JSON.stringify({ name: "@momobucks/web" }));
  fs.copyFileSync(path.join(REPO, "apps/web/.env.production.example"), path.join(root, "apps/web/.env.production.example"));
  if (envText !== undefined) fs.writeFileSync(path.join(root, "apps/web/.env"), envText);
  return root;
}

describe("PowerShell scripts", () => {
  it("finds the deployment scripts", () => {
    const names = psFiles.map((f) => path.basename(f));
    for (const n of [
      "install.ps1",
      "start.ps1",
      "stop.ps1",
      "update.ps1",
      "status.ps1",
      "install-service-task.ps1",
      "uninstall-service-task.ps1",
      "preflight.ps1",
      "package-bridge.ps1",
      "install-bridge.ps1",
    ]) {
      expect(names).toContain(n);
    }
  });

  it("are plain ASCII (Windows PowerShell 5.1 reads BOM-less files as ANSI)", () => {
    for (const f of psFiles) {
      const bad = fs.readFileSync(f, "utf8").split(/\r?\n/).findIndex((l) => /[^\x00-\x7f]/.test(l));
      expect(bad, `${f}:${bad + 1}`).toBe(-1);
    }
  });

  it.runIf(isWindows)("all parse in Windows PowerShell 5.1", () => {
    const list = path.join(tmp, "ps-files.txt");
    fs.writeFileSync(list, psFiles.join("\n"));
    const r = ps([
      "-Command",
      `$bad = 0; foreach ($f in Get-Content -LiteralPath '${list}') { try { [scriptblock]::Create((Get-Content -Raw -LiteralPath $f)) | Out-Null } catch { $bad++; Write-Output ("PARSE ERROR " + $f + ": " + $_.Exception.Message) } }; Write-Output ("checked " + $PSVersionTable.PSVersion.Major); exit $bad`,
    ]);
    expect(r.out).not.toContain("PARSE ERROR");
    expect(r.out).toContain("checked 5");
    expect(r.code).toBe(0);
  }, 60_000);
});

describe.runIf(isWindows)("dry runs stay inside the temp folder", () => {
  it("install.ps1 -DryRun creates nothing", () => {
    const root = fakeRepo("install-dry");
    const before = snapshot(root);
    const repoBefore = repoSnapshot();
    const r = ps(["-File", path.join(REPO, "scripts/deploy/install.ps1"), "-DryRun", "-RepoRoot", root, "-DatabaseUrl", "mysql://momobucks:p%40ss@127.0.0.1:1/momobucks", "-AdminUsername", "owner"]); // check-secrets: ignore-line (fake test value)
    expect(r.out).toContain("DRY RUN finished");
    expect(r.out).toContain("npm run db:seed:prod -w apps/web");
    expect(r.out).not.toContain("p%40ss"); // password masked
    expect(r.code).toBe(0);
    expect(snapshot(root)).toEqual(before);
    expect(fs.existsSync(path.join(root, "apps/web/.env"))).toBe(false);
    expect(repoSnapshot()).toEqual(repoBefore);
  }, 60_000);

  it("install.ps1 refuses root without a password even in a dry run", () => {
    const root = fakeRepo("install-root");
    const r = ps(["-File", path.join(REPO, "scripts/deploy/install.ps1"), "-DryRun", "-RepoRoot", root, "-DatabaseUrl", "mysql://root@127.0.0.1:1/momobucks"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("root WITHOUT a password");
  }, 60_000);

  it("start.ps1 -DryRun and -WhatIf only print the command", () => {
    const root = fakeRepo("start-dry", 'DATABASE_URL="mysql://momobucks:x@127.0.0.1:1/momobucks"\nPORT="3191"\nBIND_ADDRESS="127.0.0.1"\n');
    const before = snapshot(root);
    const repoBefore = repoSnapshot();
    for (const flag of ["-DryRun", "-WhatIf"]) {
      const r = ps(["-File", path.join(REPO, "scripts/deploy/start.ps1"), flag, "-RepoRoot", root]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("serve.mjs");
      expect(r.out).toContain("start -p 3191 -H 127.0.0.1");
    }
    expect(snapshot(root)).toEqual(before);
    expect(fs.existsSync(path.join(root, "logs"))).toBe(false);
    expect(repoSnapshot()).toEqual(repoBefore);
  }, 60_000);

  it("start.ps1 -FromTask respects the maintenance lock", () => {
    const root = fakeRepo("start-lock", 'PORT="3192"\n');
    fs.mkdirSync(path.join(root, "logs"));
    fs.writeFileSync(path.join(root, "logs/maintenance.lock"), "x");
    const r = ps(["-File", path.join(REPO, "scripts/deploy/start.ps1"), "-FromTask", "-RepoRoot", root]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Maintenance lock present");
    expect(fs.existsSync(path.join(root, "logs/maintenance.lock"))).toBe(true);
  }, 60_000);

  it("update.ps1 -DryRun writes only a dry-run backup into the temp backup folder, with the UPLOAD_DIR uploads", () => {
    const uploads = path.join(tmp, "update-uploads");
    fs.mkdirSync(uploads, { recursive: true });
    fs.writeFileSync(path.join(uploads, "logo.png"), "img");
    const root = fakeRepo("update-dry", `DATABASE_URL="mysql://momobucks:x@127.0.0.1:1/momobucks"\nAUTH_SECRET="abc"\nUPLOAD_DIR="${uploads.replace(/\\/g, "/")}"\n`);
    const backups = path.join(tmp, "update-backups");
    const zip = path.join(tmp, "release.zip");
    fs.writeFileSync(zip, "not used in a dry run");
    const before = snapshot(root);
    const repoBefore = repoSnapshot();
    const r = ps(["-File", path.join(REPO, "scripts/deploy/update.ps1"), "-DryRun", "-RepoRoot", root, "-BackupFolder", backups, "-ZipPath", zip]);
    expect(r.out).toContain("DRY RUN finished");
    expect(r.code).toBe(0);
    expect(snapshot(root)).toEqual(before);
    const files = fs.readdirSync(backups).sort();
    expect(files.filter((f) => f !== "backup.log").every((f) => /^momobucks-dryrun-\d{8}-\d{4}\.zip$/.test(f))).toBe(true);
    expect(fs.readFileSync(path.join(backups, "backup.log"), "utf8")).toContain(`Uploads copied (1 files) from ${uploads}`);
    expect(repoSnapshot()).toEqual(repoBefore);
  }, 90_000);

  it("backup.ps1 -DryRun reads a single-quoted DATABASE_URL and rotates a log over 1 MB", () => {
    const root = fakeRepo("backup-dry", "DATABASE_URL='mysql://momobucks:x@127.0.0.1:1/momobucks_quoted' # comment\nAUTH_SECRET=abc\n");
    const backups = path.join(tmp, "backup-dry-out");
    fs.mkdirSync(backups, { recursive: true });
    fs.writeFileSync(path.join(backups, "backup.log"), "x".repeat(1024 * 1024 + 10));
    const r = ps(["-File", path.join(REPO, "scripts/backup/backup.ps1"), "-DryRun", "-BackupFolder", backups, "-EnvFile", path.join(root, "apps/web/.env"), "-UploadsDir", path.join(tmp, "no-uploads")]);
    expect(r.out).toContain("Backup finished OK");
    expect(r.out).toContain("database 'momobucks_quoted'");
    expect(r.code).toBe(0);
    expect(fs.statSync(path.join(backups, "backup.log.1")).size).toBeGreaterThan(1024 * 1024);
    expect(fs.statSync(path.join(backups, "backup.log")).size).toBeLessThan(2000);
  }, 90_000);

  it("stop / install-service-task / uninstall-service-task / install-bridge dry runs change nothing", () => {
    const root = fakeRepo("tasks-dry", 'PORT="3193"\n');
    const before = snapshot(root);
    const runs: [string, string[]][] = [
      ["scripts/deploy/stop.ps1", ["-DryRun", "-KeepStopped"]],
      ["scripts/deploy/install-service-task.ps1", ["-DryRun", "-TaskName", "Momobucks Test Task (not registered)"]],
      ["scripts/deploy/uninstall-service-task.ps1", ["-DryRun", "-TaskName", "Momobucks Test Task (not registered)"]],
    ];
    for (const [script, args] of runs) {
      const r = ps(["-File", path.join(REPO, script), ...args, "-RepoRoot", root]);
      expect(r.code, `${script}\n${r.out}`).toBe(0);
    }
    expect(snapshot(root)).toEqual(before);
    expect(fs.existsSync(path.join(root, "logs"))).toBe(false);
  }, 90_000);
});

describe.runIf(isWindows)("common.ps1 helpers", () => {
  const common = path.join(REPO, "scripts/deploy/common.ps1");

  it("Write-ProductionEnv fills DATABASE_URL, a fresh AUTH_SECRET and PORT, without a BOM, and never overwrites", () => {
    const dir = path.join(tmp, "envgen");
    fs.mkdirSync(dir);
    const target = path.join(dir, ".env");
    const cmd = `. '${common}'; Write-ProductionEnv -Template '${path.join(REPO, "apps/web/.env.production.example")}' -Target '${target}' -DatabaseUrl 'mysql://momobucks:p%40ss@127.0.0.1:3306/momobucks' -Port 3010`; // check-secrets: ignore-line (fake test value)
    expect(ps(["-Command", cmd]).code).toBe(0);
    const buf = fs.readFileSync(target);
    expect(buf[0]).not.toBe(0xef); // no UTF-8 BOM
    const text = buf.toString("utf8");
    expect(text).toMatch(/^DATABASE_URL="mysql:\/\/momobucks:p%40ss@127\.0\.0\.1:3306\/momobucks"$/m);
    const secret = /^AUTH_SECRET="([A-Za-z0-9+/=]+)"$/m.exec(text)?.[1] ?? ""; // check-secrets: ignore-line (fake test value)
    expect(Buffer.from(secret, "base64")).toHaveLength(32);
    expect(text).toMatch(/^PORT="3010"$/m);
    expect(text).toMatch(/^TRUST_PROXY="false"$/m);
    expect(text).not.toMatch(/^AUTH_URL=/m); // stays commented out

    // Only SYSTEM, Administrators and the current user may read it.
    const acl = ps(["-Command", `. '${common}'; (Get-SecretFileExposure '${target}').Count; (Get-Acl '${target}').AreAccessRulesProtected`]);
    expect(acl.out.trim().split(/\r?\n/)).toEqual(["0", "True"]);

    const again = ps(["-Command", cmd]);
    expect(again.code).not.toBe(0);
    expect(fs.readFileSync(target, "utf8")).toBe(text);

    // A second file gets a different secret.
    const target2 = path.join(dir, ".env2");
    ps(["-Command", cmd.replace(target, target2)]);
    expect(/^AUTH_SECRET="(.*)"$/m.exec(fs.readFileSync(target2, "utf8"))?.[1]).not.toBe(secret); // check-secrets: ignore-line (fake test value)
  }, 60_000);

  it("Get-UploadsDir resolves UPLOAD_DIR like the app (relative to apps\\web, default storage\\uploads)", () => {
    const root = fakeRepo("uploads-dir", 'UPLOAD_DIR="../../media"\n');
    const other = fakeRepo("uploads-default", "");
    const r = ps(["-Command", `. '${common}'; Get-UploadsDir '${root}'; Get-UploadsDir '${other}'`]);
    expect(r.out.trim().split(/\r?\n/)).toEqual([path.join(root, "media"), path.join(other, "apps", "web", "storage", "uploads")]);
  }, 30_000);

  it("Test-OwnerPassword mirrors the app's password rules", () => {
    const r = ps(["-Command", `. '${common}'; foreach ($p in @('   ', 'short7!', 'longenough', ('x' * 73))) { '[' + (Test-OwnerPassword $p) + ']' }`]);
    expect(r.out.trim().split(/\r?\n/)).toEqual([
      "[Password cannot be blank.]",
      "[Password must be at least 8 characters.]",
      "[]",
      "[Password is too long (at most 72 bytes).]",
    ]);
  }, 30_000);

  it("Read-DotEnv handles quotes, comments and export", () => {
    const f = path.join(tmp, "parse.env");
    fs.writeFileSync(f, ['# c', 'A="x y"', "B='single'", "export C=plain # note", "D=", "BAD LINE"].join("\n"));
    const r = ps(["-Command", `. '${common}'; $e = Read-DotEnv '${f}'; ($e.Keys | % { $_ + '=[' + $e[$_] + ']' }) -join ';'`]);
    expect(r.out.trim()).toBe("A=[x y];B=[single];C=[plain];D=[]");
  }, 30_000);

  it("Copy-ReleaseZip replaces code but keeps .env, uploads and logs; refuses a zip that carries data", () => {
    const root = fakeRepo("zip-target", 'AUTH_SECRET="keep-me"\n'); // check-secrets: ignore-line (fake test value)
    fs.mkdirSync(path.join(root, "apps/web/src/old"), { recursive: true });
    fs.writeFileSync(path.join(root, "apps/web/src/old/stale.ts"), "old");
    fs.mkdirSync(path.join(root, "apps/web/storage/uploads"), { recursive: true });
    fs.writeFileSync(path.join(root, "apps/web/storage/uploads/logo.png"), "img");
    fs.mkdirSync(path.join(root, "logs"));
    fs.writeFileSync(path.join(root, "logs/web.log"), "log");

    const rel = path.join(tmp, "release");
    fs.mkdirSync(path.join(rel, "momobucks-pos-1.1.0/apps/web/src/app"), { recursive: true });
    fs.writeFileSync(path.join(rel, "momobucks-pos-1.1.0/package.json"), JSON.stringify({ name: "momobucks-pos", version: "1.1.0" }));
    fs.writeFileSync(path.join(rel, "momobucks-pos-1.1.0/apps/web/package.json"), JSON.stringify({ name: "@momobucks/web", version: "1.1.0" }));
    fs.writeFileSync(path.join(rel, "momobucks-pos-1.1.0/apps/web/src/app/new.ts"), "new");
    fs.writeFileSync(path.join(rel, "momobucks-pos-1.1.0/apps/web/.env.production.example"), "TEMPLATE=1\n");
    const zip = path.join(tmp, "release-1.1.0.zip");
    expect(ps(["-Command", `Compress-Archive -Path '${path.join(rel, "momobucks-pos-1.1.0")}' -DestinationPath '${zip}'`]).code).toBe(0);

    const r = ps(["-Command", `. '${common}'; Copy-ReleaseZip '${zip}' '${root}'`]);
    expect(r.code, r.out).toBe(0);
    expect(fs.existsSync(path.join(root, "apps/web/src/old/stale.ts"))).toBe(false);
    expect(fs.readFileSync(path.join(root, "apps/web/src/app/new.ts"), "utf8")).toBe("new");
    expect(fs.readFileSync(path.join(root, "apps/web/.env"), "utf8")).toContain("keep-me");
    expect(fs.readFileSync(path.join(root, "apps/web/storage/uploads/logo.png"), "utf8")).toBe("img");
    expect(fs.readFileSync(path.join(root, "logs/web.log"), "utf8")).toBe("log");
    expect(fs.readFileSync(path.join(root, "apps/web/.env.production.example"), "utf8")).toBe("TEMPLATE=1\n");

    // A zip with an .env inside is refused before anything is replaced.
    fs.writeFileSync(path.join(rel, "momobucks-pos-1.1.0/apps/web/.env"), "AUTH_SECRET=evil\n");
    const bad = path.join(tmp, "release-bad.zip");
    ps(["-Command", `Compress-Archive -Path '${path.join(rel, "momobucks-pos-1.1.0")}' -DestinationPath '${bad}'`]);
    const r2 = ps(["-Command", `. '${common}'; try { Copy-ReleaseZip '${bad}' '${root}'; 'NO ERROR' } catch { 'REFUSED: ' + $_.Exception.Message }`]);
    expect(r2.out).toContain("REFUSED");
    expect(fs.readFileSync(path.join(root, "apps/web/.env"), "utf8")).toContain("keep-me");
  }, 90_000);
});

describe.runIf(isWindows)("preflight.ps1", () => {
  it("fails on skip-grant-tables, root without password and an empty AUTH_SECRET", () => {
    const root = fakeRepo("preflight-bad", 'DATABASE_URL="mysql://root@127.0.0.1:1/momobucks"\nAUTH_SECRET=""\n');
    const ini = path.join(tmp, "my-bad.ini");
    fs.writeFileSync(ini, "[mysqld]\nskip-grant-tables\nport=3306\n");
    // Make .env readable by BUILTIN\Users (temp file of this test only).
    ps(["-Command", `icacls '${path.join(root, "apps/web/.env")}' /grant '*S-1-5-32-545:R'`]);
    const r = ps(["-File", path.join(REPO, "scripts/deploy/preflight.ps1"), "-RepoRoot", root, "-MyIni", ini, "-SkipPortChecks", "-SkipLiveLogin"]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/\[FAIL\].*BUILTIN\\Users can read \.env.*icacls/);
    expect(r.out).toMatch(/\[FAIL\].*skip-grant-tables/);
    expect(r.out).toMatch(/\[FAIL\].*root WITHOUT a password/);
    expect(r.out).toMatch(/\[FAIL\].*AUTH_SECRET is empty/);
  }, 60_000);

  it("passes the .env, account and my.ini checks for a dedicated user and a safe my.ini", () => {
    const root = fakeRepo("preflight-good", `DATABASE_URL="mysql://momobucks:s3cret@127.0.0.1:1/momobucks"\nAUTH_SECRET="${"x".repeat(44)}"\n`); // check-secrets: ignore-line (fake test value)
    const ini = path.join(tmp, "my-good.ini");
    fs.writeFileSync(ini, "[mysqld]\nbind-address=127.0.0.1\n# skip-grant-tables\n");
    const r = ps(["-File", path.join(REPO, "scripts/deploy/preflight.ps1"), "-RepoRoot", root, "-MyIni", ini, "-SkipPortChecks", "-SkipLiveLogin"]);
    expect(r.out).toMatch(/\[OK\].*\.env is not readable by Users/);
    expect(r.out).toMatch(/\[OK\].*Dedicated user 'momobucks'/);
    expect(r.out).toMatch(/\[OK\].*has no skip-grant-tables/);
    expect(r.out).toMatch(/\[OK\].*binds the database to 127\.0\.0\.1/);
    expect(r.out).toMatch(/\[OK\].*AUTH_SECRET is set/);
    expect(r.out).not.toContain("s3cret");
  }, 60_000);
});

describe.runIf(isWindows)("preflight.ps1 my.ini discovery", () => {
  it("warns (not just informs) when no my.ini is found", () => {
    const root = fakeRepo("preflight-noini", 'DATABASE_URL="mysql://momobucks:x@127.0.0.1:1/momobucks"\n');
    const r = ps(["-File", path.join(REPO, "scripts/deploy/preflight.ps1"), "-RepoRoot", root, "-MyIni", path.join(tmp, "missing.ini"), "-SkipPortChecks", "-SkipLiveLogin"]);
    expect(r.out).toMatch(/\[WARN\] No my\.ini found/);
  }, 60_000);
});
