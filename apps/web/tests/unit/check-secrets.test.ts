import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SCRIPT = path.join(process.cwd(), "scripts", "check-secrets.mjs");
const run = (args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });

// Fake values are assembled at runtime so this file itself never matches the scan.
const KEY = ["AUTH", "SECRET"].join("_");
const FAKE = "Zm9vYmFyYmF6cXV4" + "MTIzNDU2Nzg5MGFiY2RlZg==";

describe("scripts/check-secrets.mjs", () => {
  const dirs: string[] = [];
  const tmp = (files: Record<string, string>) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "secrets-"));
    dirs.push(d);
    for (const [rel, body] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
      fs.writeFileSync(path.join(d, rel), body);
    }
    return d;
  };
  afterAll(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

  it("passes on the repository's tracked files", () => {
    const r = run([]);
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
  });

  it("passes on a clean tree with placeholders", () => {
    const d = tmp({
      "apps/web/.env.example": `${KEY}=""\nDATABASE_URL="mysql://root@127.0.0.1:3306/momobucks"\n`,
      "docs/x.md": `Set ${KEY}=<generate with npx auth secret>; url mysql://user:password@host/db\n`,
    });
    expect(run(["--root", d]).status).toBe(0);
  });

  it.each([
    ["env-style secret", { "config/app.env.txt": `${KEY}=${FAKE}\n` }],
    ["quoted secret in code", { "src/a.ts": `const c = { ${KEY}: "${FAKE}" };\n` }],
    ["database password", { "src/db.ts": `const u = "mysql://app:${FAKE.slice(0, 12)}@10.0.0.5/pos";\n` }],
    ["private key", { "k.pem": ["-----BEGIN", "PRIVATE KEY-----"].join(" ") + "\nabc\n" }],
    ["committed .env", { "apps/web/.env": "X=1\n" }],
    ["bcrypt hash", { "seed.sql": "$2b$12$" + "a".repeat(53) + "\n" }],
    ["non-empty secret in .env.example", { "apps/web/.env.example": `${KEY}="${FAKE}"\n` }],
  ])("fails on a planted %s", (_name, files) => {
    const r = run(["--root", tmp(files)]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("finding");
    // Never echoes the secret value.
    expect(r.stderr).not.toContain(FAKE);
  });
});
