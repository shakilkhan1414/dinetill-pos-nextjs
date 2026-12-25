import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Session plumbing replaced by a controllable session; everything below it
// (getSessionUser → loadAuthUser → DB, runAction, services) is real.
const h = vi.hoisted(() => ({ session: null as null | { authUser: { id: number }; sv: number }, signOut: vi.fn() }));
vi.mock("@/lib/auth/config", () => ({
  auth: async () => h.session,
  signIn: vi.fn(),
  signOut: h.signOut,
}));
// login/actions.ts imports AuthError from next-auth, which cannot load under Vitest.
vi.mock("next-auth", () => ({ AuthError: class AuthError extends Error {}, default: () => ({}) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), updateTag: vi.fn(), refresh: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "10.8.0.1" }) }));

import path from "node:path";
import { pathToFileURL } from "node:url";
import { prisma } from "@/lib/db";
import { authorizeCredentials } from "@/lib/auth/login";
import { hashPassword } from "@/lib/auth/password";
import { requirePageUser } from "@/lib/rbac/page";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { ROUTE_PERMISSIONS } from "@/lib/rbac/routes";
import { scanAuthz } from "../../server/authz-scan";
import { resetTestDb } from "../reset";

/**
 * RF2 / Review Focus 2: an account with mustChangePassword is bounced to
 * /change-password by every guarded page, refused by every server action and
 * route handler, and can only change its password or sign out.
 */

const USERNAME = "mcp_owner";
const PW = "Temp@Pass2026";
const MESSAGE = "Change your password before continuing.";
const EXEMPT = new Set(["loginAction", "signOutAction", "changePasswordAction"]);
let userId: number;

async function signInSession(password = PW) {
  const r = await authorizeCredentials({ username: USERNAME, password, ip: "10.8.0.1" }, new Date(), prisma);
  if (!r.ok) throw new Error(r.error);
  h.session = { authUser: { id: r.user.id }, sv: r.sessionVersion };
  return r;
}

beforeAll(async () => {
  await resetTestDb();
  const sa = await prisma.role.findUniqueOrThrow({ where: { name: "SUPER_ADMIN" } });
  const branch = await prisma.branch.findFirstOrThrow();
  const u = await prisma.user.create({
    data: { username: USERNAME, passwordHash: await hashPassword(PW), name: "Owner", roleId: sa.id, branchId: branch.id, mustChangePassword: true },
  });
  userId = u.id;
  await prisma.employee.create({ data: { userId, branchId: branch.id, name: "Owner", maxDiscountPercent: "100" } });
});

afterAll(async () => {
  await resetTestDb();
  await prisma.$disconnect();
});

describe("mustChangePassword (RF2)", () => {
  it("sign-in succeeds but carries the flag", async () => {
    const r = await signInSession();
    expect(r.user.mustChangePassword).toBe(true);
  });

  it("every guarded page redirects to /change-password (requirePageUser), for every permission", async () => {
    await signInSession();
    const perms = new Set([...PERMISSIONS, ...ROUTE_PERMISSIONS.map((r) => r.permission)]);
    for (const p of perms) {
      await expect(requirePageUser(p, "/admin")).rejects.toThrow("REDIRECT:/change-password");
    }
  });

  it("every exported server action is refused with the change-password message (except sign-in/out and change-password)", async () => {
    await signInSession();
    const src = path.join(process.cwd(), "src");
    const { actionFiles } = scanAuthz(src);
    let called = 0;
    for (const rel of actionFiles) {
      const mod = (await import(pathToFileURL(path.join(src, rel)).href)) as Record<string, unknown>;
      for (const [name, fn] of Object.entries(mod)) {
        if (typeof fn !== "function" || EXEMPT.has(name)) continue;
        const result = await (fn as (i: unknown) => Promise<unknown>)({});
        expect({ action: `${rel}#${name}`, result }).toEqual({ action: `${rel}#${name}`, result: { ok: false, error: MESSAGE } });
        called++;
      }
    }
    expect(called).toBeGreaterThan(60);
  });

  it("route handlers answer 403", async () => {
    await signInSession();
    const routes: [string, string, Record<string, unknown>][] = [
      ["@/app/api/reports/audit/route", "http://x/api/reports/audit", {}],
      ["@/app/api/reports/expenses/route", "http://x/api/reports/expenses", {}],
      ["@/app/api/reports/momo-sales/route", "http://x/api/reports/momo-sales", {}],
      ["@/app/api/reports/employee-performance/route", "http://x/api/reports/employee-performance", {}],
      ["@/app/api/reports/[slug]/route", "http://x/api/reports/inventory", { params: Promise.resolve({ slug: "inventory" }) }],
      ["@/app/api/reports/export/[slug]/route", "http://x/api/reports/export/inventory?format=csv", { params: Promise.resolve({ slug: "inventory" }) }],
      // Private media (expense receipts): refused before the file is even looked up.
      ["@/app/media/[...path]/route", "http://x/media/receipts/r1.pdf", { params: Promise.resolve({ path: ["receipts", "r1.pdf"] }) }],
    ];
    for (const [mod, url, ctx] of routes) {
      const { GET } = (await import(/* @vite-ignore */ mod)) as { GET: (r: Request, c: unknown) => Promise<Response> };
      const res = await GET(new Request(url), ctx);
      expect({ mod, status: res.status }).toEqual({ mod, status: 403 });
    }
  });

  it("change-password works for the flagged account, clears the flag and ends the session; then everything is allowed", async () => {
    await signInSession();
    const { changePasswordAction } = await import("@/app/(auth)/change-password/actions");
    const bad = await changePasswordAction({ current: PW, next: "short", confirm: "short" });
    expect(bad).toMatchObject({ ok: false, fieldErrors: { next: expect.stringMatching(/at least/) } });
    h.signOut.mockClear();
    const ok = await changePasswordAction({ current: PW, next: "Owner@Real2027", confirm: "Owner@Real2027" });
    expect(ok).toBeUndefined();
    expect(h.signOut).toHaveBeenCalledWith({ redirectTo: "/login?changed=1" });
    const row = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(row.mustChangePassword).toBe(false);
    // The old session is dead …
    await expect(requirePageUser("dashboard.view", "/admin")).rejects.toThrow("REDIRECT:/login?next=%2Fadmin");
    // … a new sign-in with the new password reaches the pages.
    const r = await signInSession("Owner@Real2027");
    expect(r.user.mustChangePassword).toBe(false);
    await expect(requirePageUser("dashboard.view", "/admin")).resolves.toMatchObject({ id: userId });
  });

  it("change-password needs a live session", async () => {
    h.session = null;
    const { changePasswordAction } = await import("@/app/(auth)/change-password/actions");
    expect(await changePasswordAction({ current: "x", next: "Whatever@123", confirm: "Whatever@123" })).toMatchObject({ ok: false });
  });
});
