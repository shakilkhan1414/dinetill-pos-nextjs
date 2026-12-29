import { randomUUID } from "node:crypto";
import { mkdir, realpath, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DomainError } from "./errors";

export type UploadKind = "categories" | "products" | "shop";
/** Media kinds served by /media; `receipts` (expense receipts) are private to expenses.manage. */
const KINDS: readonly string[] = ["categories", "products", "shop", "receipts"];
export const PRIVATE_MEDIA_KINDS: readonly string[] = ["receipts"];
// The app folder, derived from this file (src/server/uploads.ts) so it does not depend on process.cwd().
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MAX_BYTES = 2 * 1024 * 1024;
const BAD_IMAGE = "Image must be JPG, PNG or WebP under 2 MB";
export const RECEIPT_MAX_BYTES = 5 * 1024 * 1024;
export const BAD_RECEIPT = "Receipt must be a JPG, PNG, WebP or PDF up to 5 MB";

/** Upload root: `UPLOAD_DIR` (relative paths from the app dir), default `<app>/storage/uploads`. Read per call. */
function uploadRoot(): string {
  return path.resolve(/*turbopackIgnore: true*/ APP_DIR, process.env.UPLOAD_DIR || "storage/uploads");
}

/** Image type by magic bytes (the client-supplied name/type is never trusted). */
function detectExt(b: Uint8Array): "jpg" | "png" | "webp" | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (
    b.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)
  ) {
    return "png";
  }
  if (
    b.length >= 12 &&
    String.fromCharCode(...b.subarray(0, 4)) === "RIFF" &&
    String.fromCharCode(...b.subarray(8, 12)) === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

/** Writes validated bytes as `<kind>/<uuid>.<ext>` and returns the public URL. */
async function store(kind: string, ext: string, bytes: Uint8Array): Promise<string> {
  const name = `${randomUUID()}.${ext}`;
  const dir = path.join(/*turbopackIgnore: true*/ uploadRoot(), kind);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(/*turbopackIgnore: true*/ dir, name), bytes);
  return `/media/${kind}/${name}`;
}

/** Validates and stores an image; returns its public `/media/<kind>/<uuid>.<ext>` URL. */
export async function saveImage(file: File, kind: UploadKind): Promise<string> {
  if (file.size === 0 || file.size > MAX_BYTES) throw new DomainError(BAD_IMAGE, "image");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > MAX_BYTES) throw new DomainError(BAD_IMAGE, "image");
  const ext = detectExt(bytes);
  if (!ext) throw new DomainError(BAD_IMAGE, "image");
  return store(kind, ext, bytes);
}

/**
 * Validates and stores an expense receipt — JPG/PNG/WebP image or PDF (by
 * magic bytes: `%PDF-`), at most 5 MB; returns `/media/receipts/<uuid>.<ext>`.
 */
export async function saveReceipt(file: File): Promise<string> {
  if (file.size === 0 || file.size > RECEIPT_MAX_BYTES) throw new DomainError(BAD_RECEIPT, "attachment");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length === 0 || bytes.length > RECEIPT_MAX_BYTES) throw new DomainError(BAD_RECEIPT, "attachment");
  const isPdf = bytes.length >= 5 && String.fromCharCode(...bytes.subarray(0, 5)) === "%PDF-";
  const ext = isPdf ? "pdf" : detectExt(bytes);
  if (!ext) throw new DomainError(BAD_RECEIPT, "attachment");
  return store("receipts", ext, bytes);
}

/** Deletes a stored `/media/...` file (best effort; unsafe or foreign URLs are ignored). */
export async function removeMediaFile(url: string | null | undefined): Promise<void> {
  if (!url || !url.startsWith("/media/")) return;
  const full = resolveMediaPath(url.slice("/media/".length).split("/"));
  if (full) await unlink(full).catch(() => {});
}

const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Absolute file path inside the upload root for `/media/<kind>/<file>`, or null if anything looks unsafe. */
export function resolveMediaPath(segments: string[]): string | null {
  if (segments.length !== 2) return null;
  const [kind, file] = segments;
  if (!KINDS.includes(kind) || file.includes("..") || !SAFE_SEGMENT.test(file)) return null;
  const root = uploadRoot();
  const full = path.resolve(/*turbopackIgnore: true*/ root, kind, file);
  if (!full.startsWith(root + path.sep)) return null;
  return full;
}

/**
 * Like `resolveMediaPath`, but also resolves symbolic links / junctions: the
 * real file must still lie inside the real upload root, so a link planted in
 * the upload folder cannot expose other files. Null when the file does not
 * exist or points outside.
 */
export async function resolveMediaRealPath(segments: string[]): Promise<string | null> {
  const file = resolveMediaPath(segments);
  if (!file) return null;
  try {
    const [realRoot, realFile] = await Promise.all([realpath(/*turbopackIgnore: true*/ uploadRoot()), realpath(/*turbopackIgnore: true*/ file)]);
    const rel = path.relative(realRoot, realFile);
    if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) return null;
    return realFile;
  } catch {
    return null;
  }
}
