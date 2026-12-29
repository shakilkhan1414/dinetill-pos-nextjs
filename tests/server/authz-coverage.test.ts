import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scanAuthz, type Finding } from "./authz-scan";

/**
 * Authorization coverage (Phase 9, Review Focus 3): every server action, route
 * handler and page is gated, except the documented entries below. A new
 * action / route / page without a permission check fails this file.
 * (Merged from the former tests/server/admin-guards.test.ts.)
 */

const SRC = path.join(process.cwd(), "src");

/** `file#name` → reason. Keep every entry justified. */
const ALLOWLIST: Record<string, string> = {
  "app/(auth)/login/actions.ts#loginAction": "Sign-in itself: no session yet (throttled per username and per IP).",
  "lib/auth/actions.ts#signOutAction": "Sign-out must always work, also for an account that must change its password.",
  "app/(auth)/change-password/actions.ts#changePasswordAction":
    "Own password only; requires a live session (getSessionUser checks sessionVersion), no permission so mustChangePassword accounts can reach it; throttled like login.",
  "app/api/auth/[...nextauth]/route.ts#GET": "Auth.js endpoints (session, csrf, sign-in callback).",
  "app/api/auth/[...nextauth]/route.ts#POST": "Auth.js endpoints (sign-in, sign-out, session update — the jwt callback never trusts client data).",
  "app/api/health/route.ts#GET": "Public liveness / readiness probe for monitoring; returns no business data.",
};

/** Pages that do not call requirePageUser(permission): reason per entry. */
const PAGE_ALLOWLIST: Record<string, string> = {
  "app/page.tsx": "Redirects to the role home or /login; renders nothing.",
  "app/(auth)/login/page.tsx": "Sign-in form.",
  "app/(auth)/change-password/page.tsx": "Any signed-in user (redirects to /login otherwise); must be reachable with mustChangePassword.",
  "app/forbidden/page.tsx": "Static 403 page.",
};

const key = (f: Finding) => `${f.file}#${f.name}`;

describe("authorization coverage: server actions and route handlers", () => {
  const result = scanAuthz(SRC);

  it("finds the action and route files", () => {
    expect(result.actionFiles.length).toBeGreaterThan(10);
    expect(result.routeFiles.length).toBeGreaterThan(5);
    expect(result.actionFiles).toContain("app/(pos)/pos/actions.ts");
    expect(result.routeFiles).toContain("app/media/[...path]/route.ts");
  });

  it("every exported server action calls runAction with a permission, every route handler requires one", () => {
    const missing = result.findings.filter((f) => !(key(f) in ALLOWLIST)).map((f) => `${f.kind}: ${key(f)}`);
    expect(missing).toEqual([]);
  });

  it("allowlisted action entries still exist (no stale exemptions for actions)", () => {
    const flagged = new Set(result.findings.map(key));
    const stale = Object.keys(ALLOWLIST).filter((k) => !k.startsWith("app/api/health/") && !flagged.has(k));
    expect(stale).toEqual([]);
  });
});

describe("authorization coverage: the scanner itself", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "authz-scan-"));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const write = (rel: string, body: string) => {
    const f = path.join(tmp, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, body);
  };

  it("flags a fixture action without a permission and passes gated ones", () => {
    write(
      "app/x/actions.ts",
      `"use server";
import { runAction } from "@/server/action";
export async function okAction(input: unknown) {
  return runAction({ permission: "pos.sell", schema, input, run: async () => 1 });
}
export async function viaHelper(input: unknown) { return helper(input); }
async function helper(input: unknown) { return runAction({ permission: ["a", "b"], schema, input, run }); }
export async function noPermission(input: unknown) {
  return runAction({ schema, input, run: async () => 1 } as never);
}
export async function emptyPermission(input: unknown) {
  return runAction({ permission: [], schema, input, run });
}
export async function plain() { return db.secret.findMany(); }
export const arrow = async () => db.secret.findMany();
`,
    );
    const names = scanAuthz(tmp).findings.map((f) => f.name).sort();
    expect(names).toEqual(["arrow", "emptyPermission", "noPermission", "plain"]);
  });

  it("flags an ungated route, follows re-exports and reports inline use server", () => {
    write("app/api/a/route.ts", `import { requirePermission } from "@/lib/rbac/guard";\nexport async function GET() { const u = await requirePermission("x"); return u; }\nexport async function POST() { return new Response("open"); }`);
    write("app/api/b/route.ts", `import { assertPermission, getSessionUser } from "@/lib/rbac/guard";\nexport async function GET() { const u = await getSessionUser(); assertPermission(u, "x"); }`);
    write("app/api/c/route.ts", `export { GET } from "../a/route";\nexport { POST } from "../a/route";`);
    write("components/Inline.tsx", `export function C() { async function act() { "use server"; } return null; }`);
    const found = scanAuthz(tmp).findings.map((f) => `${f.kind}:${f.file}#${f.name}`).sort();
    expect(found).toEqual(
      expect.arrayContaining([
        "route:app/api/a/route.ts#POST",
        "route:app/api/c/route.ts#POST",
        "inline-use-server:components/Inline.tsx#act",
        "action:app/x/actions.ts#noPermission",
      ]),
    );
    expect(found).not.toContain("route:app/api/a/route.ts#GET");
    expect(found).not.toContain("route:app/api/b/route.ts#GET");
    expect(found).not.toContain("route:app/api/c/route.ts#GET");
  });

  it("reports default exports and finds use server among all leading directives", () => {
    write("app/d/actions.ts", `"use strict";\n"use server";\nexport default async function () { return 1; }\n`);
    write("app/e/actions.ts", `'use server';\nasync function f() { return 1; }\nexport default f;\n`);
    write("app/f/actions.ts", `"use server";\nconst g = async () => 1;\nexport { g as default };\n`);
    write("app/g/Inline.tsx", `export function C() { const a = async () => { "use strict"; "use server"; return 1; }; return a; }`);
    const found = scanAuthz(tmp).findings.map((f) => `${f.kind}:${f.file}#${f.name}`);
    expect(found).toEqual(
      expect.arrayContaining([
        "action:app/d/actions.ts#default",
        "action:app/e/actions.ts#default",
        "action:app/f/actions.ts#default",
        "inline-use-server:app/g/Inline.tsx#(anonymous)",
      ]),
    );
  });

  it("gates count only when imported from @/lib/rbac/guard / @/server/action", () => {
    write(
      "app/h/actions.ts",
      `"use server";
import { runAction as run2 } from "@/server/action";
import * as guard from "@/lib/rbac/guard";
import { requirePermission as fakeRequire } from "@/lib/not-the-guard";
import { runAction } from "./my-action";
async function requirePermission(_p: string) { return null; }
export async function localLookAlike() { await requirePermission("x"); }
export async function wrongModule() { await fakeRequire("x"); }
export async function wrongRunAction(input: unknown) { return runAction({ permission: "x", input }); }
export async function aliased(input: unknown) { return run2({ permission: "pos.sell", input }); }
export async function namespaced() { await guard.requirePermission("pos.sell"); }
`,
    );
    write(
      "app/api/i/route.ts",
      `async function requirePermission() {}\nexport async function GET() { await requirePermission(); return new Response("x"); }`,
    );
    const found = scanAuthz(tmp).findings.map((f) => `${f.kind}:${f.file}#${f.name}`);
    expect(found).toEqual(
      expect.arrayContaining([
        "action:app/h/actions.ts#localLookAlike",
        "action:app/h/actions.ts#wrongModule",
        "action:app/h/actions.ts#wrongRunAction",
        "route:app/api/i/route.ts#GET",
      ]),
    );
    expect(found).not.toContain("action:app/h/actions.ts#aliased");
    expect(found).not.toContain("action:app/h/actions.ts#namespaced");
  });
});

function pages(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? pages(p) : e.name === "page.tsx" ? [p] : [];
  });
}

describe("authorization coverage: pages", () => {
  const files = pages(path.join(SRC, "app")).map((f) => path.relative(SRC, f).split(path.sep).join("/"));
  it("finds pages", () => expect(files.filter((f) => f.startsWith("app/(admin)/")).length).toBeGreaterThan(10));
  it.each(files.filter((f) => !(f in PAGE_ALLOWLIST)).map((f) => [f]))("%s calls requirePageUser with a permission", (f) => {
    expect(fs.readFileSync(path.join(SRC, f), "utf8")).toMatch(/await requirePageUser\(\s*"[a-z_.]+"/);
  });
  it("allowlisted pages exist", () => {
    expect(Object.keys(PAGE_ALLOWLIST).filter((f) => !files.includes(f))).toEqual([]);
  });
});
