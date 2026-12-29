/**
 * Post-login `next` target, or `fallback` unless `next` is a plain relative
 * same-site path. Rejects protocol-relative (`//host`), backslash (`/\host`,
 * which browsers treat as `//`), absolute URLs, control characters (browsers
 * strip tab/newline, so `/\t/host` would become `//host`) and the login page
 * itself (avoids a redirect loop).
 */
export function safeNextPath(next: string | null | undefined, fallback: string): string {
  if (!next || !next.startsWith("/")) return fallback;
  if (next.startsWith("//") || next.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001f\u007f]/.test(next)) return fallback;
  if (next === "/login" || next.startsWith("/login?") || next.startsWith("/login/")) return fallback;
  return next;
}
