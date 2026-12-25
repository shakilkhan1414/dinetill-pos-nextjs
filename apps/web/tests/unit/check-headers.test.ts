import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { securityHeaders } from "@/lib/security-headers";

const SCRIPT = path.join(process.cwd(), "scripts", "check-headers.mjs");

describe("scripts/check-headers.mjs", () => {
  const dirs: string[] = [];
  afterAll(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

  /** A fake app dir: sources at t=1000 s, build at `buildAt`. */
  function app(headers: { key: string; value: string }[] | null, buildAt = 2000) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "hdrs-"));
    dirs.push(d);
    fs.mkdirSync(path.join(d, ".next"));
    fs.mkdirSync(path.join(d, "src/lib"), { recursive: true });
    for (const f of ["next.config.ts", "src/lib/security-headers.ts"]) {
      fs.writeFileSync(path.join(d, f), "x");
      fs.utimesSync(path.join(d, f), 1000, 1000);
    }
    if (headers) {
      fs.writeFileSync(path.join(d, ".next/BUILD_ID"), "abc");
      fs.writeFileSync(path.join(d, ".next/routes-manifest.json"), JSON.stringify({ headers: [{ source: "/:path*", headers }] }));
      for (const f of [".next/BUILD_ID", ".next/routes-manifest.json"]) fs.utimesSync(path.join(d, f), buildAt, buildAt);
    }
    return d;
  }
  const run = (dir: string, authUrl = "") =>
    spawnSync(process.execPath, [SCRIPT, "--dir", dir], { encoding: "utf8", env: { ...process.env, AUTH_URL: authUrl } });

  it("passes on a fresh build with the production headers", () => {
    const r = run(app(securityHeaders({ dev: false })));
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
  });

  it("fails without a build, on a stale build, with dev CSP, and on HSTS mismatch", () => {
    expect(run(app(null)).stderr).toContain("no production build");
    expect(run(app(securityHeaders({ dev: false }), 500)).stderr).toContain("build is older than next.config.ts");
    expect(run(app(securityHeaders({ dev: true }))).stderr).toContain("unsafe-eval");
    expect(run(app(securityHeaders({ dev: false })), "https://pos.example.com").stderr).toContain("no Strict-Transport-Security");
    expect(run(app(securityHeaders({ dev: false, authUrl: "https://pos.example.com" })), "https://pos.example.com").status).toBe(0);
    expect(run(app([])).status).toBe(1);
  });
});
