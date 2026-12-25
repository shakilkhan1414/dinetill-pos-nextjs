import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BACKUP_FILE_RE, readBackupFolder } from "@/server/settings/backup";

let dir: string;
beforeAll(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mb-backup-")));
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const isWindows = process.platform === "win32";

describe("readBackupFolder", () => {
  it("reports not configured / invalid / missing / empty", async () => {
    expect(await readBackupFolder(null)).toEqual({ state: "not_configured" });
    expect(await readBackupFolder("")).toEqual({ state: "not_configured" });
    expect((await readBackupFolder(path.join(dir, "nope"))).state).toBe(isWindows ? "missing" : "invalid_folder");
    if (isWindows) expect(await readBackupFolder(dir)).toEqual({ state: "empty", folder: dir });
  });

  it("rejects traversal and non-normalised paths without touching the disk", async () => {
    for (const bad of [`${dir}\\..\\..`, `${dir}\\.`, "..\\..\\Windows", "C:\\Windows\\System32\\..", "relative\\dir", `${dir}\\*`, `${dir}/`]) {
      expect((await readBackupFolder(bad)).state, bad).toBe("invalid_folder");
    }
  });

  it.runIf(isWindows)("lists only momobucks-YYYYMMDD-HHMM.zip files and returns the newest by name", async () => {
    fs.writeFileSync(path.join(dir, "momobucks-20261201-0200.zip"), "a");
    fs.writeFileSync(path.join(dir, "momobucks-20261212-0200.zip"), "abcd");
    fs.writeFileSync(path.join(dir, "momobucks-20261210-0200.zip"), "ab");
    fs.writeFileSync(path.join(dir, "backup.log"), "log");
    fs.writeFileSync(path.join(dir, "momobucks-latest.zip"), "x");
    fs.mkdirSync(path.join(dir, "momobucks-20991231-2359.zip")); // a directory, not a file
    const s = await readBackupFolder(dir);
    expect(s.state).toBe("ok");
    if (s.state !== "ok") return;
    expect(s.count).toBe(3);
    expect(s.totalSize).toBe(7);
    expect(s.latest.fileName).toBe("momobucks-20261212-0200.zip");
    expect(s.latest.size).toBe(4);
    expect(Object.keys(s.latest).sort()).toEqual(["fileName", "modifiedAt", "size"]);
  });
});

describe.runIf(isWindows)("backup.ps1 -DryRun", () => {
  it("creates momobucks-dryrun-YYYYMMDD-HHMM.zip (never listed as a real backup) with the placeholder dump and uploads, logs, exits 0", async () => {
    const out = path.join(dir, "dry");
    const uploads = path.join(dir, "uploads-src");
    fs.mkdirSync(path.join(uploads, "products"), { recursive: true });
    fs.writeFileSync(path.join(uploads, "products", "a.png"), "png");
    const script = path.resolve(import.meta.dirname, "../../../../../scripts/backup/backup.ps1");
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        script,
        "-BackupFolder",
        out,
        "-KeepDays",
        "7",
        "-DatabaseUrl",
        "mysql://root:s3cret@127.0.0.1:3306/momobucks_dry",
        "-UploadsDir",
        uploads,
        "-DryRun",
      ],
      { stdio: "pipe", timeout: 120_000 },
    );
    const zips = fs.readdirSync(out).filter((n) => n.endsWith(".zip"));
    expect(zips).toHaveLength(1);
    expect(zips[0]).toMatch(/^momobucks-dryrun-\d{8}-\d{4}\.zip$/);
    expect(zips[0]).not.toMatch(BACKUP_FILE_RE);
    expect((await readBackupFolder(out)).state).toBe("empty");
    expect(fs.readdirSync(out).some((n) => n.endsWith(".tmp"))).toBe(false);
    const log = fs.readFileSync(path.join(out, "backup.log"), "utf8");
    expect(log).toContain("DRY RUN");
    expect(log).toContain("Uploads copied (1 files)");
    expect(log).toContain("Backup finished OK");
    expect(log).not.toContain("s3cret");
  }, 130_000);

  it("exits non-zero and logs the failure when the database URL is missing", () => {
    const out = path.join(dir, "fail");
    const script = path.resolve(import.meta.dirname, "../../../../../scripts/backup/backup.ps1");
    let code = 0;
    try {
      execFileSync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, "-BackupFolder", out, "-EnvFile", path.join(dir, "missing.env"), "-DryRun"],
        { stdio: "pipe", timeout: 120_000 },
      );
    } catch (e) {
      code = (e as { status: number }).status;
    }
    expect(code).toBe(1);
    expect(fs.readFileSync(path.join(out, "backup.log"), "utf8")).toContain("BACKUP FAILED");
  }, 130_000);
});
