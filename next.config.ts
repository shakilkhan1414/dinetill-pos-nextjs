import fs from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";
import { isHttpsUrl, securityHeaders } from "./src/lib/security-headers";

type ConfigEnv = { NODE_ENV?: string; AUTH_URL?: string };

/**
 * `env` is read when Next calls `headers()` (at build time for `next build`,
 * so AUTH_URL must be set before building for HSTS). Only an explicit
 * NODE_ENV=development (`next dev`) relaxes the CSP.
 */
export function createNextConfig(env: ConfigEnv = process.env as ConfigEnv): NextConfig {
  return {
    // pdfkit reads its standard-font AFM files from its own package directory at
    // runtime, which breaks when bundled; exceljs is Node-only too.
    serverExternalPackages: ["pdfkit", "exceljs"],
    cacheComponents: true,
    partialPrefetching: true,
    // Default 1 MB would reject uploads before the server validates them: images
    // are <= 2 MB, expense receipts <= 5 MB (RECEIPT_MAX_BYTES) plus form overhead.
    experimental: { serverActions: { bodySizeLimit: "6mb" }, agentUpgrade: false },
    poweredByHeader: false,
    // `next dev` would print every server action with its arguments, passwords included.
    logging: { serverFunctions: false },
    // With `agentUpgrade` above: stops `next dev` writing instruction files into the project.
    agentRules: false,
    // Security headers on every response (CSP, nosniff, frame denial, …;
    // HSTS only when AUTH_URL is https).
    async headers() {
      return [
        {
          source: "/:path*",
          headers: securityHeaders({ dev: env.NODE_ENV === "development", authUrl: env.AUTH_URL }),
        },
      ];
    },
  };
}

/**
 * `next start` only: warn when AUTH_URL is https but the build being served has
 * no HSTS header (headers are baked in at build time — AUTH_URL was not set
 * when building).
 */
export function warnIfHstsMissing(env: ConfigEnv = process.env as ConfigEnv, argv: string[] = process.argv, dir: string = process.cwd()): string | null {
  if (!argv.includes("start") || !isHttpsUrl(env.AUTH_URL)) return null;
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, ".next", "routes-manifest.json"), "utf8")) as {
      headers?: { headers: { key: string }[] }[];
    };
    const hasHsts = (manifest.headers ?? []).some((r) => r.headers.some((h) => h.key.toLowerCase() === "strict-transport-security"));
    if (hasHsts) return null;
  } catch {
    // No readable build: `next start` reports that itself.
    return null;
  }
  const msg = "[security] AUTH_URL is https but this build has no Strict-Transport-Security header: set AUTH_URL and run `npm run build` again.";
  console.warn(msg);
  return msg;
}

warnIfHstsMissing();

const nextConfig: NextConfig = createNextConfig();

export default nextConfig;
