#!/usr/bin/env node
/**
 * `npm run check:headers` — validates the security headers baked into an
 * existing production build (builds nothing). Run after `npm run build`, before
 * `next start` / deploying:
 * - `.next/BUILD_ID` and `.next/routes-manifest.json` exist and are newer than
 *   next.config.ts and src/lib/security-headers.ts (otherwise: rebuild);
 * - the catch-all rule carries CSP (frame-ancestors 'none', object-src 'none',
 *   no 'unsafe-eval'), X-Frame-Options DENY, nosniff, Referrer-Policy,
 *   Permissions-Policy;
 * - Strict-Transport-Security is present exactly when AUTH_URL (environment, or
 *   apps/web/.env) is https.
 * Options: `--dir <apps/web path>` (default: this script's app).
 * Exit 0 = OK, 1 = problems (listed).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

function authUrlFrom(appDir, env) {
  if (env.AUTH_URL !== undefined) return env.AUTH_URL;
  const f = path.join(appDir, ".env");
  if (!fs.existsSync(f)) return undefined;
  const m = /^\s*AUTH_URL\s*=\s*["']?([^"'\r\n#]*)/m.exec(fs.readFileSync(f, "utf8"));
  return m ? m[1].trim() : undefined;
}

const isHttps = (u) => {
  try {
    return new URL(u).protocol === "https:";
  } catch {
    return false;
  }
};

/** Returns a list of problems (empty = OK). */
export function checkBuiltHeaders(appDir, env = process.env) {
  const problems = [];
  const next = path.join(appDir, ".next");
  const buildId = path.join(next, "BUILD_ID");
  const manifestFile = path.join(next, "routes-manifest.json");
  if (!fs.existsSync(buildId) || !fs.existsSync(manifestFile)) return ["no production build found (.next/BUILD_ID / routes-manifest.json): run `npm run build`"];
  const built = Math.min(fs.statSync(buildId).mtimeMs, fs.statSync(manifestFile).mtimeMs);
  for (const src of ["next.config.ts", "src/lib/security-headers.ts"]) {
    const f = path.join(appDir, src);
    if (fs.existsSync(f) && fs.statSync(f).mtimeMs > built) problems.push(`build is older than ${src}: run \`npm run build\` again`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  const rule = (manifest.headers ?? []).find((r) => r.source === "/:path*");
  if (!rule) return [...problems, "no catch-all (/:path*) header rule in the build"];
  const h = Object.fromEntries(rule.headers.map((x) => [x.key.toLowerCase(), x.value]));
  const csp = h["content-security-policy"] ?? "";
  if (!csp) problems.push("missing Content-Security-Policy");
  if (!csp.includes("frame-ancestors 'none'")) problems.push("CSP lacks frame-ancestors 'none'");
  if (!csp.includes("object-src 'none'")) problems.push("CSP lacks object-src 'none'");
  if (csp.includes("unsafe-eval")) problems.push("CSP allows 'unsafe-eval' (development build?)");
  if (h["x-frame-options"] !== "DENY") problems.push("X-Frame-Options is not DENY");
  if (h["x-content-type-options"] !== "nosniff") problems.push("X-Content-Type-Options is not nosniff");
  if (!h["referrer-policy"]) problems.push("missing Referrer-Policy");
  if (!h["permissions-policy"]) problems.push("missing Permissions-Policy");
  const https = isHttps(authUrlFrom(appDir, env));
  if (https && !h["strict-transport-security"]) problems.push("AUTH_URL is https but the build has no Strict-Transport-Security: set AUTH_URL before `npm run build`");
  if (!https && h["strict-transport-security"]) problems.push("the build sends Strict-Transport-Security but AUTH_URL is not https");
  return problems;
}

function main(argv) {
  const i = argv.indexOf("--dir");
  const appDir = i >= 0 ? path.resolve(argv[i + 1] ?? ".") : path.resolve(here, "..");
  const problems = checkBuiltHeaders(appDir);
  if (problems.length) {
    console.error(`check-headers: ${problems.length} problem(s):`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log("check-headers: OK (security headers present in the production build)");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
