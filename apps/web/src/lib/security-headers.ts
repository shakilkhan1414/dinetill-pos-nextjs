/**
 * HTTP security headers for every response (wired in next.config.ts
 * `headers()`, which is evaluated at BUILD time: set AUTH_URL before
 * `next build` for HSTS). Pure, so it is unit tested.
 *
 * CSP notes:
 * - Next.js App Router streams inline bootstrap scripts and MUI / emotion
 *   inject <style> tags, so script-src and style-src need 'unsafe-inline'
 *   (nonces would force every page to render dynamically). 'unsafe-eval' is
 *   only allowed in development (React Refresh / dev overlay).
 * - connect-src allows http://127.0.0.1:* and http://localhost:* for the
 *   local print bridge on the cashier PC.
 * - Receipt printing / preview use srcdoc iframes, which inherit this policy
 *   and are not affected by frame-ancestors / X-Frame-Options.
 */

export type SecurityHeaderOptions = {
  /** `next dev` (allows 'unsafe-eval' and dev websockets). */
  dev: boolean;
  /** AUTH_URL; HSTS is sent only when it is https. */
  authUrl?: string;
};

export type Header = { key: string; value: string };

export function contentSecurityPolicy(dev: boolean): string {
  const directives: [string, ...string[]][] = [
    ["default-src", "'self'"],
    ["script-src", "'self'", "'unsafe-inline'", ...(dev ? ["'unsafe-eval'"] : [])],
    ["style-src", "'self'", "'unsafe-inline'"],
    ["img-src", "'self'", "data:", "blob:"],
    ["font-src", "'self'", "data:"],
    ["connect-src", "'self'", "http://127.0.0.1:*", "http://localhost:*", ...(dev ? ["ws://127.0.0.1:*", "ws://localhost:*"] : [])],
    ["object-src", "'none'"],
    ["base-uri", "'self'"],
    ["form-action", "'self'"],
    ["frame-ancestors", "'none'"],
  ];
  return directives.map((d) => d.join(" ")).join("; ");
}

export function isHttpsUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

export function securityHeaders(opts: SecurityHeaderOptions): Header[] {
  const headers: Header[] = [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(opts.dev) },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "same-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  ];
  if (isHttpsUrl(opts.authUrl)) {
    headers.push({ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" });
  }
  return headers;
}
