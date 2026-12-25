/**
 * Soft-deleted rows keep their unique name by gaining a `--deleted-<id>`
 * (catalog, inventory) or `#deleted-<id>` (usernames) suffix. Strip it for
 * display; never use the result as a key.
 */
const DELETED_SUFFIX = /(?:--|#)deleted-\d+$/;

export function displayName(name: string): string;
export function displayName(name: string | null | undefined): string | null;
export function displayName(name: string | null | undefined): string | null {
  if (name == null) return null;
  return name.replace(DELETED_SUFFIX, "");
}
