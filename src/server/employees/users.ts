import { Prisma } from "@/generated/prisma/client";
import { hashPassword } from "@/lib/auth/password";
import type { AuthUser } from "@/lib/auth/login";
import { assertPermission, canChangeOwnPassword } from "@/lib/rbac/check";
import { FLOOR_ROLES } from "@/lib/rbac/permissions";
import { DomainError } from "@/server/errors";
import {
  assertCanManage,
  assertNotLastAdmin,
  inTx,
  insertAccount,
  isAdmin,
  isSelf,
  loadTarget,
  mayAssignRole,
  passwordMinLength,
  prepareAccount,
  toRow,
  usernameTakenOnClash,
  type Db,
  type EmployeeRow,
} from "./employees";
import { validatePassword } from "./passwords";
import { HAS_ACCOUNT, NO_ACCOUNT, ROLE_NOT_ALLOWED, ROLE_NOT_FOUND, type AccountInput } from "./schemas";

/** Login-account operations on an employee (role, password) and per-user activity. */

/** Matches login.ts: failed attempts older than this no longer count toward a lock. */
const LOCK_WINDOW_MS = 15 * 60_000;

export type RoleOption = { id: number; name: string };

/** Roles the actor may assign: everything for admins, floor roles (cashier, kitchen) otherwise. */
export async function listAssignableRoles(db: Db, actor: AuthUser): Promise<RoleOption[]> {
  assertPermission(actor, "employees.manage");
  const roles = await db.role.findMany({
    where: isAdmin(actor) ? {} : { name: { in: [...FLOOR_ROLES] } },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  return roles.filter((r) => mayAssignRole(actor, r.name));
}

/** Adds a login to an employee who has none. */
export async function createAccount(db: Db, actor: AuthUser, employeeId: number, input: AccountInput): Promise<EmployeeRow> {
  assertPermission(actor, "employees.manage");
  const acc = await prepareAccount(db, actor, input, "");
  return usernameTakenOnClash(
    () =>
      inTx(db, async (tx) => {
        const e = await loadTarget(tx, actor, employeeId);
        assertCanManage(actor, e);
        if (e.userId !== null) throw new DomainError(HAS_ACCOUNT);
        const userId = await insertAccount(tx, actor, acc, e.name, "", e.isActive);
        await tx.employee.update({ where: { id: e.id }, data: { userId } });
        return toRow(await loadTarget(tx, actor, employeeId), actor);
      }),
    "username",
  );
}

/** Requires `roles.manage` (super admin). Never on oneself; never demotes the last super admin. */
export async function changeRole(db: Db, actor: AuthUser, employeeId: number, roleId: number): Promise<EmployeeRow> {
  assertPermission(actor, "employees.manage");
  assertPermission(actor, "roles.manage");
  // A role deleted between the lookup and the update fails the FK (P2003): same as "not found".
  return roleGoneSafe(() => inTx(db, async (tx) => {
    const e = await loadTarget(tx, actor, employeeId);
    if (!e.user) throw new DomainError(NO_ACCOUNT);
    if (isSelf(actor, e)) throw new DomainError("You cannot change your own role");
    // P8-R6: a target whose CURRENT role is SUPER_ADMIN is re-roled only by a SUPER_ADMIN.
    assertCanManage(actor, e);
    const role = await tx.role.findUnique({ where: { id: roleId }, select: { id: true, name: true } });
    if (!role) throw new DomainError(ROLE_NOT_FOUND, "roleId");
    if (!mayAssignRole(actor, role.name)) throw new DomainError(ROLE_NOT_ALLOWED, "roleId");
    if (role.id === e.user.roleId) return toRow(e, actor);
    if (role.name !== "SUPER_ADMIN") await assertNotLastAdmin(tx, e);
    await tx.user.update({
      where: { id: e.user.id },
      // sessionVersion bump: the user's existing sessions end on their next request.
      data: { roleId: role.id, sessionVersion: { increment: 1 } },
    });
    return toRow(await loadTarget(tx, actor, employeeId), actor);
  }));
}

async function roleGoneSafe<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") throw new DomainError(ROLE_NOT_FOUND, "roleId");
    throw e;
  }
}

/**
 * Sets a new password (settings min length, ≤ 72 bytes), clears the lockout
 * (counters and the failed attempts that would re-lock it) and revokes the
 * account's existing sessions (sessionVersion bump: they end on their next request).
 * Sets mustChangePassword (except for cashiers, who cannot change their own
 * password): the user replaces the admin-chosen password at next sign-in.
 */
export async function resetPassword(db: Db, actor: AuthUser, employeeId: number, newPassword: string): Promise<EmployeeRow> {
  assertPermission(actor, "employees.manage");
  if (typeof newPassword !== "string") throw new DomainError("Enter a password", "password");
  const pwError = validatePassword(newPassword, await passwordMinLength(db, actor.branchId));
  if (pwError) throw new DomainError(pwError, "password");
  // Check access before the slow hash.
  const pre = await loadTarget(db, actor, employeeId);
  assertCanManage(actor, pre);
  if (!pre.user) throw new DomainError(NO_ACCOUNT);
  const passwordHash = await hashPassword(newPassword);
  return inTx(db, async (tx) => {
    const e = await loadTarget(tx, actor, employeeId);
    assertCanManage(actor, e);
    if (!e.user || e.user.id !== pre.user!.id) throw new DomainError(NO_ACCOUNT);
    const now = new Date();
    const mustChange = canChangeOwnPassword(e.user.role.name);
    await tx.user.update({
      where: { id: e.user.id },
      // The admin knows this password: the user must pick their own at next sign-in.
      data: { passwordHash, failedLoginCount: 0, lockedUntil: null, sessionVersion: { increment: 1 }, mustChangePassword: mustChange },
    });
    await tx.loginAttempt.deleteMany({
      where: { username: e.user.username, success: false, createdAt: { gt: new Date(now.getTime() - LOCK_WINDOW_MS) } },
    });
    return toRow(await loadTarget(tx, actor, employeeId), actor);
  });
}

