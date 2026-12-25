import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import nextConfig, { createNextConfig, warnIfHstsMissing } from "../../next.config";
import { contentSecurityPolicy, securityHeaders } from "@/lib/security-headers";

const byKey = (hs: { key: string; value: string }[]) => Object.fromEntries(hs.map((h) => [h.key, h.value]));

async function configHeaders(env: { NODE_ENV?: string; AUTH_URL?: string }) {
  const rules = await createNextConfig(env).headers!();
  expect(rules).toHaveLength(1);
  expect(rules[0].source).toBe("/:path*");
  return byKey(rules[0].headers);
}

describe("security headers (next.config headers())", () => {
  it("production: CSP without unsafe-eval, frame denial, nosniff, referrer and permissions policy, no HSTS on http", async () => {
    const h = await configHeaders({ NODE_ENV: "production", AUTH_URL: "http://192.168.1.10:3000" });
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["X-Frame-Options"]).toBe("DENY");
    expect(h["Referrer-Policy"]).toBe("same-origin");
    expect(h["Permissions-Policy"]).toBe("camera=(), microphone=(), geolocation=()");
    expect(h["Strict-Transport-Security"]).toBeUndefined();
    const csp = h["Content-Security-Policy"];
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).toContain("connect-src 'self' http://127.0.0.1:* http://localhost:*");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
  });

  it("HSTS only when AUTH_URL is https", async () => {
    expect((await configHeaders({ NODE_ENV: "production", AUTH_URL: "https://pos.example.com" }))["Strict-Transport-Security"]).toMatch(/^max-age=\d+/);
    expect((await configHeaders({ NODE_ENV: "production" }))["Strict-Transport-Security"]).toBeUndefined();
    expect(securityHeaders({ dev: false, authUrl: "not a url" }).map((x) => x.key)).not.toContain("Strict-Transport-Security");
  });

  it("only an explicit development NODE_ENV allows unsafe-eval (fail-closed)", async () => {
    expect((await configHeaders({ NODE_ENV: "development" }))["Content-Security-Policy"]).toContain("'unsafe-eval'");
    for (const NODE_ENV of [undefined, "test", "production", "staging"]) {
      expect((await configHeaders({ NODE_ENV }))["Content-Security-Policy"]).not.toContain("unsafe-eval");
    }
    expect(contentSecurityPolicy(false)).not.toContain("ws:");
  });

  it("next start warns when AUTH_URL is https but the served build has no HSTS", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "hsts-"));
    try {
      fs.mkdirSync(path.join(d, ".next"));
      const write = (headers: { key: string; value: string }[]) =>
        fs.writeFileSync(path.join(d, ".next/routes-manifest.json"), JSON.stringify({ headers: [{ source: "/:path*", headers }] }));
      const https = { AUTH_URL: "https://pos.example.com" };
      const start = ["node", "next", "start"];
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      write(securityHeaders({ dev: false }));
      expect(warnIfHstsMissing(https, start, d)).toMatch(/Strict-Transport-Security/);
      expect(warnIfHstsMissing(https, ["node", "next", "build"], d)).toBeNull();
      expect(warnIfHstsMissing({ AUTH_URL: "http://10.0.0.2:3000" }, start, d)).toBeNull();
      write(securityHeaders({ dev: false, authUrl: https.AUTH_URL }));
      expect(warnIfHstsMissing(https, start, d)).toBeNull();
      warn.mockRestore();
    } finally {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it("the default export disables X-Powered-By and keeps the existing options", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
    expect(nextConfig.cacheComponents).toBe(true);
    expect(typeof nextConfig.headers).toBe("function");
  });

  // After `next build`, the headers are baked into the routes manifest. Only a
  // build newer than the header sources is meaningful; otherwise skip loudly
  // (`npm run check:headers` is the deploy-time gate).
  const manifest = path.join(process.cwd(), ".next", "routes-manifest.json");
  const buildId = path.join(process.cwd(), ".next", "BUILD_ID");
  const mtime = (f: string) => fs.statSync(f).mtimeMs;
  const hasBuild = fs.existsSync(manifest) && fs.existsSync(buildId);
  const fresh =
    hasBuild &&
    Math.min(mtime(manifest), mtime(buildId)) >=
      Math.max(mtime(path.join(process.cwd(), "next.config.ts")), mtime(path.join(process.cwd(), "src/lib/security-headers.ts")));
  if (!fresh) {
    console.warn(
      `[headers.test] SKIPPED build-output check: ${hasBuild ? ".next is older than next.config.ts / security-headers.ts" : "no .next build"} — run \`npm run build && npm run check:headers\``,
    );
  }
  it.skipIf(!fresh)("the build output carries the headers (.next/routes-manifest.json)", () => {
    const m = JSON.parse(fs.readFileSync(manifest, "utf8")) as { headers: { source: string; headers: { key: string; value: string }[] }[] };
    const rule = m.headers.find((r) => r.source === "/:path*");
    expect(rule).toBeDefined();
    const h = byKey(rule!.headers);
    expect(h["X-Frame-Options"]).toBe("DENY");
    expect(h["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
    expect(h["Content-Security-Policy"]).not.toContain("unsafe-eval");
  });
});
