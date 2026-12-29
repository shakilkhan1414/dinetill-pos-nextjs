import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { authorizeCredentials, type AuthUser } from "@/lib/auth/login";
import { refreshAuthToken, sessionUserFrom, tokenSessionVersion, TOKEN_REFRESH_MS } from "@/lib/auth/token";
import { loadAuthUser } from "@/lib/rbac/check";
import { ROLE_PERMISSIONS } from "@/lib/rbac/permissions";
import { createEmployee, deleteEmployee, setEmployeeActive } from "@/server/employees/employees";
import { changeRole, resetPassword } from "@/server/employees/users";
import { updateRole } from "@/server/roles/roles";
import { changeOwnPassword } from "@/server/account/password";
import { resetTestDb } from "../reset";

/**
 * Review Focus 1 / RF1: a password reset, role change, deactivation, delete,
 * own password change or a grant change on the role ends the affected
 * user's existing sessions on their very next request (getSessionUser core),
 * not within 60 s.
 */

const IP = "10.9.0.1";
const PW = "Secret@123";
let admin: AuthUser;
const roles: Record<string, number> = {};
let seq = 0;

type Session = { authUser: AuthUser; sv: number };

/** Signs in like the Credentials provider: the token carries the user snapshot and `sv`. */
async function signIn(username: string, password = PW): Promise<Session> {
  const r = await authorizeCredentials({ username, password, ip: IP }, new Date(), prisma);
  if (!r.ok) throw new Error(`login failed: ${r.error}`);
  return { authUser: r.user, sv: r.sessionVersion };
}

async function newEmployee(role = "CASHIER") {
  const username = `sv${++seq}`;
  const row = await createEmployee(prisma, admin, {
    name: `Session ${seq}`,
    maxDiscountPercent: "5",
    account: { username, password: PW, roleId: roles[role] },
  });
  return { username, employeeId: row.id, userId: row.account!.userId };
}

const live = (s: Session) => sessionUserFrom(s, prisma);

beforeAll(async () => {
  await resetTestDb();
  admin = (await loadAuthUser((await prisma.user.findUniqueOrThrow({ where: { username: "admin" } })).id, prisma))!;
  for (const r of await prisma.role.findMany()) roles[r.name] = r.id;
});

afterAll(async () => {
  await resetTestDb();
  await prisma.$disconnect();
});

describe("session versioning (RF1)", { timeout: 60_000 }, () => {
  it("a sessionVersion bump kills an existing token on the next getSessionUser, even while the JWT snapshot is fresh", async () => {
    const e = await newEmployee();
    const s = await signIn(e.username);
    expect((await live(s))?.id).toBe(e.userId);
    // Fresh token: the jwt callback keeps it for up to 60 s without a DB read …
    const token = { ...s, refreshedAt: Date.now() };
    await prisma.user.update({ where: { id: e.userId }, data: { sessionVersion: { increment: 1 } } });
    expect(await refreshAuthToken(token, Date.now(), prisma)).toBe(token);
    // … but every guarded request re-checks the DB: revoked immediately.
    expect(await live(s)).toBeNull();
    // A stale token is dropped by the jwt callback too.
    expect(await refreshAuthToken({ ...s, refreshedAt: Date.now() - TOKEN_REFRESH_MS - 1 }, Date.now(), prisma)).toBeNull();
    // A new sign-in carries the new version.
    const s2 = await signIn(e.username);
    expect(s2.sv).toBe(s.sv + 1);
    expect(await live(s2)).not.toBeNull();
  });

  it("tokens issued before sv existed count as version 0: valid until the first bump", async () => {
    const e = await newEmployee();
    const legacy = { authUser: (await signIn(e.username)).authUser } as { authUser: AuthUser; sv?: number };
    expect(tokenSessionVersion(legacy)).toBe(0);
    expect(await sessionUserFrom(legacy, prisma)).not.toBeNull();
    expect(await refreshAuthToken({ ...legacy, refreshedAt: 0 }, Date.now(), prisma)).not.toBeNull();
    await prisma.user.update({ where: { id: e.userId }, data: { sessionVersion: { increment: 1 } } });
    expect(await sessionUserFrom(legacy, prisma)).toBeNull();
    expect(await refreshAuthToken({ ...legacy, refreshedAt: 0 }, Date.now(), prisma)).toBeNull();
    // Malformed sv values never match a bumped version.
    expect(tokenSessionVersion({ sv: "1" })).toBe(0);
    expect(tokenSessionVersion({ sv: 1.5 })).toBe(0);
  });

  it("a client-forged session without the user's current version is rejected", async () => {
    const e = await newEmployee();
    const s = await signIn(e.username);
    expect(await live({ ...s, sv: s.sv + 1 })).toBeNull();
    expect(await sessionUserFrom(null, prisma)).toBeNull();
  });

  it("admin password reset revokes the user's sessions (a cashier is not forced to change it: only the admin can)", async () => {
    const e = await newEmployee();
    const s = await signIn(e.username);
    await resetPassword(prisma, admin, e.employeeId, "Brand@New99");
    expect(await live(s)).toBeNull();
    const again = await signIn(e.username, "Brand@New99");
    expect(again.authUser.mustChangePassword).toBe(false);
    expect((await live(again))?.mustChangePassword).toBe(false);
  });

  it("role change revokes the user's sessions", async () => {
    const e = await newEmployee("CASHIER");
    const s = await signIn(e.username);
    await changeRole(prisma, admin, e.employeeId, roles.MANAGER);
    expect(await live(s)).toBeNull();
    expect((await live(await signIn(e.username)))?.role).toBe("MANAGER");
  });

  it("deactivation revokes for good: reactivating does not revive the old session", async () => {
    const e = await newEmployee();
    const s = await signIn(e.username);
    await setEmployeeActive(prisma, admin, e.employeeId, false);
    expect(await live(s)).toBeNull();
    await setEmployeeActive(prisma, admin, e.employeeId, true);
    expect(await live(s)).toBeNull();
    expect(await live(await signIn(e.username))).not.toBeNull();
  });

  it("delete revokes the user's sessions", async () => {
    const e = await newEmployee();
    const s = await signIn(e.username);
    await deleteEmployee(prisma, admin, e.employeeId);
    expect(await live(s)).toBeNull();
  });

  it("a cashier cannot change their own password", async () => {
    const e = await newEmployee("CASHIER");
    const s = await signIn(e.username);
    await expect(changeOwnPassword(prisma, (await live(s))!, { current: PW, next: "Mine@2027x" }, { ip: IP })).rejects.toThrow("Ask the admin to reset your password.");
  });

  it("own password change revokes every session of the account, including the current one", async () => {
    const e = await newEmployee("SUPER_ADMIN");
    const a = await signIn(e.username);
    const b = await signIn(e.username);
    await changeOwnPassword(prisma, (await live(a))!, { current: PW, next: "Mine@2027x" }, { ip: IP });
    expect(await live(a)).toBeNull();
    expect(await live(b)).toBeNull();
  });

  it("a grant change on a role revokes the sessions of the role's other users in the same transaction", async () => {
    const e = await newEmployee("MANAGER");
    const s = await signIn(e.username);
    const adminSession = await signIn("admin", "Admin@12345");
    await updateRole(prisma, admin, roles.MANAGER, { permissionKeys: [...ROLE_PERMISSIONS.MANAGER, "settings.manage"] });
    expect(await live(s)).toBeNull();
    expect(await live(adminSession)).not.toBeNull();
    // A description-only edit does not revoke.
    const s2 = await signIn(e.username);
    await updateRole(prisma, admin, roles.MANAGER, { permissionKeys: [...ROLE_PERMISSIONS.MANAGER, "settings.manage"], description: "Edited" });
    expect(await live(s2)).not.toBeNull();
    await updateRole(prisma, admin, roles.MANAGER, { permissionKeys: [...ROLE_PERMISSIONS.MANAGER] });
    expect(await live(s2)).toBeNull();
  });

  it("unrelated users keep their sessions", async () => {
    const a = await newEmployee();
    const b = await newEmployee();
    const sb = await signIn(b.username);
    await resetPassword(prisma, admin, a.employeeId, "Other@New99");
    expect(await live(sb)).not.toBeNull();
  });
});
