import { lstat, readdir } from "node:fs/promises";
import path from "node:path";
import type { AuthUser } from "@/lib/auth/login";
import { assertPermission } from "@/lib/rbac/check";
import { normaliseBackupFolder } from "./schemas";
import type { Db } from "./settings";

/** Archive names written by scripts/backup/backup.ps1. */
export const BACKUP_FILE_RE = /^momobucks-(\d{8})-(\d{4})\.zip$/;

export type BackupFile = { fileName: string; size: number; modifiedAt: Date };

export type BackupStatus =
  | { state: "not_configured" }
  | { state: "invalid_folder"; folder: string }
  | { state: "missing"; folder: string }
  | { state: "empty"; folder: string }
  | { state: "ok"; folder: string; count: number; totalSize: number; latest: BackupFile; checkedAt: Date };

/**
 * Read-only listing of the backup folder: only a validated absolute folder
 * (no `..`, no wildcards — see `normaliseBackupFolder`), only regular files
 * named like `momobucks-YYYYMMDD-HHMM.zip` directly inside it, and only their
 * names/sizes/times are returned (never a path or file contents).
 */
export async function readBackupFolder(folder: string | null): Promise<BackupStatus> {
  if (!folder) return { state: "not_configured" };
  const safe = normaliseBackupFolder(folder);
  if (!safe || safe !== folder) return { state: "invalid_folder", folder };
  let names: string[];
  try {
    const st = await lstat(/*turbopackIgnore: true*/ safe);
    if (!st.isDirectory()) return { state: "missing", folder };
    names = await readdir(/*turbopackIgnore: true*/ safe);
  } catch {
    return { state: "missing", folder };
  }
  const files: BackupFile[] = [];
  for (const name of names) {
    if (!BACKUP_FILE_RE.test(name)) continue;
    try {
      const st = await lstat(path.win32.join(safe, name));
      if (st.isFile()) files.push({ fileName: name, size: st.size, modifiedAt: st.mtime });
    } catch {
      // vanished between readdir and lstat
    }
  }
  if (files.length === 0) return { state: "empty", folder };
  // The name carries the backup time (YYYYMMDD-HHMM), so it sorts chronologically.
  files.sort((a, b) => (a.fileName < b.fileName ? 1 : a.fileName > b.fileName ? -1 : 0));
  return {
    state: "ok",
    folder,
    count: files.length,
    totalSize: files.reduce((n, f) => n + f.size, 0),
    latest: files[0],
    checkedAt: new Date(),
  };
}

/** Backup tab status for the user's branch (`settings.manage`). */
export async function getBackupStatus(db: Db, user: AuthUser): Promise<BackupStatus> {
  assertPermission(user, "settings.manage");
  const s = await db.shopSettings.findUnique({ where: { branchId: user.branchId }, select: { backupFolder: true } });
  return readBackupFolder(s?.backupFolder ?? null);
}
