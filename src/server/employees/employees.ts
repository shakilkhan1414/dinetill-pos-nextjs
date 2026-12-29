import Decimal from "decimal.js";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { hashPassword } from "@/lib/auth/password";
import { ForbiddenError, assertPermission, hasPermission } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { isUniqueViolation } from "@/server/pos/orders";
import { validatePassword } from "./passwords";
import {
  EMPLOYEE_NOT_FOUND,
  LAST_ADMIN,
  NON_ADMIN_DISCOUNT_CAP,
  ROLE_NOT_ALLOWED,
  ROLE_NOT_FOUND,
  SALARY_NOT_ALLOWED,
  USERNAME_DELETE_CLASH,
  USERNAME_TAKEN,
  accountInput,
  discountCapMessage,
  employeeInput,
  employeeUpdateInput,
  type AccountInput,
  type EmployeeInput,
  type EmployeeStatus,
  type EmployeeUpdateInput,
} from "./schemas";

/**
 * Employee records and their optional login accounts. Every function asserts
 * `employees.manage` itself, scopes to the actor's branch and audits in the
 * same transaction. Passwords, PINs and hashes are never returned or audited.
 */

export type Db = PrismaClient | Prisma.TransactionClient;

export type EmployeeAccount = {
  userId: number;
  username: string;
  roleId: number;
  roleName: string;
  isActive: boolean;
  /** lockedUntil is in the future (too many failed logins). */
  locked: boolean;
  lastLoginAt: string | null;
};

export type EmployeeRow = {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  nid: string | null;
  designation: string | null;
  /** YYYY-MM-DD */
  joinDate: string | null;
  /** null without `reports.financial`. */
  salary: string | null;
  maxDiscountPercent: string;
  isActive: boolean;
  account: EmployeeAccount | null;
};

export const ENTITY = "Employee";
export const USER_ENTITY = "User";

/** Full user/role administration (assign any role, change roles, exceed the cashier discount cap). */
export const isAdmin = (u: AuthUser) => hasPermission(u, "roles.manage");
/**
 * Only a SUPER_ADMIN may hand out the SUPER_ADMIN role (P8-R5: delegated
 * roles.manage must not escalate). `actor.role` comes from `loadAuthUser`,
 * which re-reads the DB on every request.
 */
export const isSuperAdmin = (u: AuthUser) => u.role === "SUPER_ADMIN";
export const mayAssignRole = (actor: AuthUser, roleName: string) =>
  roleName === "SUPER_ADMIN" ? isSuperAdmin(actor) : isAdmin(actor) || roleName === "CASHIER";

export function inTx<T>(db: Db, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return "$transaction" in db ? db.$transaction(fn) : fn(db);
}

export const employeeInclude = {
  user: {
    select: {
      id: true,
      username: true,
      roleId: true,
      isActive: true,
      deletedAt: true,
      lockedUntil: true,
      lastLoginAt: true,
      role: { select: { name: true } },
    },
  },
} satisfies Prisma.EmployeeInclude;

export type LoadedEmployee = Prisma.EmployeeGetPayload<{ include: typeof employeeInclude }>;

const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const toDbDate = (s: string | null | undefined) => (s ? new Date(`${s}T00:00:00Z`) : s === null ? null : undefined);

export function toRow(e: LoadedEmployee, actor: AuthUser, now = new Date()): EmployeeRow {
  const u = e.user;
  return {
    id: e.id,
    name: e.name,
    phone: e.phone,
    address: e.address,
    nid: e.nid,
    designation: e.designation,
    joinDate: ymd(e.joinDate),
    salary: hasPermission(actor, "reports.financial") ? new Decimal(e.salary.toString()).toFixed(2) : null,
    maxDiscountPercent: new Decimal(e.maxDiscountPercent.toString()).toFixed(2),
    isActive: e.isActive,
    account: u
      ? {
          userId: u.id,
          username: u.username,
          roleId: u.roleId,
          roleName: u.role.name,
          isActive: u.isActive,
          locked: !!u.lockedUntil && u.lockedUntil > now,
          lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
        }
      : null,
  };
}

/** Audit snapshot: no secrets. */
export function snapshot(e: LoadedEmployee) {
  return {
    name: e.name,
    phone: e.phone,
    address: e.address,
    nid: e.nid,
    designation: e.designation,
    joinDate: ymd(e.joinDate),
    salary: new Decimal(e.salary.toString()).toFixed(2),
    maxDiscountPercent: new Decimal(e.maxDiscountPercent.toString()).toFixed(2),
    isActive: e.isActive,
    userId: e.userId,
  };
}

export const auditBase = (actor: AuthUser) => ({ userId: actor.id, branchId: actor.branchId });

/** Live (not soft-deleted) employee in the actor's branch. */
export async function loadTarget(tx: Db, actor: AuthUser, id: number): Promise<LoadedEmployee> {
  const e = await tx.employee.findFirst({
    where: { id, branchId: actor.branchId, deletedAt: null },
    include: employeeInclude,
  });
  if (!e) throw new DomainError(EMPLOYEE_NOT_FOUND);
  return e;
}

/**
 * Non-admins (managers) may only manage employees without an account or with
 * a CASHIER account — never managers, super admins or custom roles.
 * Ruling P8-R6: an account whose role is SUPER_ADMIN (the owner) is managed
 * only by a SUPER_ADMIN; `roles.manage` (isAdmin) is not enough, so a
 * delegated role cannot edit, reset, deactivate, delete or re-role the owner.
 */
export function assertCanManage(actor: AuthUser, e: LoadedEmployee): void {
  if (e.user?.role.name === "SUPER_ADMIN" && !isSuperAdmin(actor)) throw new ForbiddenError();
  if (isAdmin(actor) || !e.user || e.user.role.name === "CASHIER") return;
  throw new ForbiddenError();
}

export function isSelf(actor: AuthUser, e: LoadedEmployee): boolean {
  return e.userId !== null && e.userId === actor.id;
}

/**
 * Refuses when `e` is an active super admin and no other active super admin
 * exists. Locks every active SUPER_ADMIN user row so two concurrent removals
 * cannot both pass.
 */
export async function assertNotLastAdmin(tx: Prisma.TransactionClient, e: LoadedEmployee): Promise<void> {
  const u = e.user;
  if (!u || u.role.name !== "SUPER_ADMIN") return;
  const rows = await tx.$queryRaw<{ id: number }[]>`
    SELECT u.id FROM \`User\` u JOIN \`Role\` r ON r.id = u.roleId
    WHERE r.name = 'SUPER_ADMIN' AND u.isActive = 1 AND u.deletedAt IS NULL
    FOR UPDATE`;
  if (!rows.some((r) => Number(r.id) !== u.id)) throw new DomainError(LAST_ADMIN);
}

export async function passwordMinLength(db: Db, branchId: number): Promise<number> {
  const s = await db.shopSettings.findUnique({ where: { branchId }, select: { passwordMinLength: true } });
  return s?.passwordMinLength ?? 8;
}

/** Discount limit rule: non-admins may not raise a limit above the cashier cap. */
export function assertDiscountAllowed(actor: AuthUser, next: string, current?: string) {
  if (isAdmin(actor)) return;
  if (current !== undefined && new Decimal(next).eq(current)) return;
  if (new Decimal(next).gt(NON_ADMIN_DISCOUNT_CAP)) {
    throw new DomainError(discountCapMessage(NON_ADMIN_DISCOUNT_CAP), "maxDiscountPercent");
  }
}

export type PreparedAccount = {
  username: string;
  passwordHash: string;
  roleId: number;
  roleName: string;
};

/**
 * Validates and hashes a new account outside any transaction (bcrypt is slow).
 * `prefix` is the form path of the account fields ("account." when nested).
 */
export async function prepareAccount(db: Db, actor: AuthUser, input: AccountInput, prefix = "account."): Promise<PreparedAccount> {
  const a = accountInput.parse(input);
  const role = await db.role.findUnique({ where: { id: a.roleId }, select: { id: true, name: true } });
  if (!role) throw new DomainError(ROLE_NOT_FOUND, `${prefix}roleId`);
  if (!mayAssignRole(actor, role.name)) throw new DomainError(ROLE_NOT_ALLOWED, `${prefix}roleId`);
  const pwError = validatePassword(a.password, await passwordMinLength(db, actor.branchId));
  if (pwError) throw new DomainError(pwError, `${prefix}password`);
  return {
    username: a.username,
    passwordHash: await hashPassword(a.password),
    roleId: role.id,
    roleName: role.name,
  };
}

/** Creates the User for a prepared account and audits it (inside the caller's tx). */
export async function insertAccount(
  tx: Prisma.TransactionClient,
  actor: AuthUser,
  acc: PreparedAccount,
  name: string,
  prefix = "account.",
  isActive = true,
): Promise<number> {
  const clash = await tx.user.findUnique({ where: { username: acc.username }, select: { id: true } });
  if (clash) throw new DomainError(USERNAME_TAKEN, `${prefix}username`);
  const user = await tx.user.create({
    data: {
      username: acc.username,
      passwordHash: acc.passwordHash,
      name,
      roleId: acc.roleId,
      branchId: actor.branchId,
      isActive,
    },
    select: { id: true, isActive: true },
  });
  return user.id;
}

/** A concurrent create can slip past the username check; the unique index then raises P2002. */
export async function usernameTakenOnClash<T>(fn: () => Promise<T>, field = "account.username"): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isUniqueViolation(e)) throw new DomainError(USERNAME_TAKEN, field);
    throw e;
  }
}

function escapeLike(s: string) {
  return s.replace(/[\\%_]/g, "\\$&");
}

export async function listEmployees(
  db: Db,
  actor: AuthUser,
  opts: { search?: string; status?: EmployeeStatus; roleId?: number } = {},
): Promise<EmployeeRow[]> {
  assertPermission(actor, "employees.manage");
  const search = opts.search?.trim().slice(0, 80);
  const q = search ? escapeLike(search) : undefined;
  const status = opts.status ?? "all";
  const rows = await db.employee.findMany({
    where: {
      branchId: actor.branchId,
      deletedAt: null,
      ...(status === "active" ? { isActive: true } : status === "inactive" ? { isActive: false } : {}),
      ...(opts.roleId ? { user: { is: { roleId: opts.roleId } } } : {}),
      ...(q
        ? {
            OR: [
              { name: { contains: q } },
              { phone: { contains: q } },
              { designation: { contains: q } },
              { user: { is: { username: { contains: q.toLowerCase() } } } },
            ],
          }
        : {}),
    },
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
    include: employeeInclude,
  });
  const now = new Date();
  return rows.map((r) => toRow(r, actor, now));
}

export async function getEmployee(db: Db, actor: AuthUser, id: number): Promise<EmployeeRow> {
  assertPermission(actor, "employees.manage");
  return toRow(await loadTarget(db, actor, id), actor);
}

export async function createEmployee(db: Db, actor: AuthUser, input: EmployeeInput): Promise<EmployeeRow> {
  assertPermission(actor, "employees.manage");
  const data = employeeInput.parse(input);
  if (data.salary !== undefined && !hasPermission(actor, "reports.financial")) {
    throw new DomainError(SALARY_NOT_ALLOWED, "salary");
  }
  assertDiscountAllowed(actor, data.maxDiscountPercent);
  const account = data.account ? await prepareAccount(db, actor, data.account) : null;

  return usernameTakenOnClash(() =>
    inTx(db, async (tx) => {
      const userId = account ? await insertAccount(tx, actor, account, data.name) : null;
      const created = await tx.employee.create({
        data: {
          branchId: actor.branchId,
          userId,
          name: data.name,
          phone: data.phone ?? null,
          address: data.address ?? null,
          nid: data.nid ?? null,
          designation: data.designation ?? null,
          joinDate: toDbDate(data.joinDate) ?? null,
          salary: data.salary ?? "0",
          maxDiscountPercent: data.maxDiscountPercent,
        },
        include: employeeInclude,
      });
      return toRow(created, actor);
    }),
  );
}

export async function updateEmployee(db: Db, actor: AuthUser, id: number, input: EmployeeUpdateInput): Promise<EmployeeRow> {
  assertPermission(actor, "employees.manage");
  const data = employeeUpdateInput.parse(input);
  if (data.salary !== undefined && !hasPermission(actor, "reports.financial")) {
    throw new DomainError(SALARY_NOT_ALLOWED, "salary");
  }
  return inTx(db, async (tx) => {
    const before = await loadTarget(tx, actor, id);
    assertCanManage(actor, before);
    assertDiscountAllowed(actor, data.maxDiscountPercent, before.maxDiscountPercent.toString());
    const updated = await tx.employee.update({
      where: { id },
      data: {
        name: data.name,
        ...(data.phone !== undefined ? { phone: data.phone } : {}),
        ...(data.address !== undefined ? { address: data.address } : {}),
        ...(data.nid !== undefined ? { nid: data.nid } : {}),
        ...(data.designation !== undefined ? { designation: data.designation } : {}),
        ...(data.joinDate !== undefined ? { joinDate: toDbDate(data.joinDate) } : {}),
        ...(data.salary !== undefined ? { salary: data.salary } : {}),
        maxDiscountPercent: data.maxDiscountPercent,
      },
      include: employeeInclude,
    });
    if (before.userId !== null && before.name !== data.name) {
      await tx.user.update({ where: { id: before.userId }, data: { name: data.name } });
    }
    return toRow(updated, actor);
  });
}

/**
 * Deactivating also deactivates the login. Either direction bumps the login's
 * sessionVersion, so sessions from before a deactivation never come back on
 * reactivation (they end on their next request).
 */
export async function setEmployeeActive(db: Db, actor: AuthUser, id: number, active: boolean): Promise<EmployeeRow> {
  assertPermission(actor, "employees.manage");
  return inTx(db, async (tx) => {
    const before = await loadTarget(tx, actor, id);
    if (!active && isSelf(actor, before)) throw new DomainError("You cannot deactivate your own account");
    assertCanManage(actor, before);
    if (!active) await assertNotLastAdmin(tx, before);
    await tx.employee.update({ where: { id }, data: { isActive: active } });
    if (before.userId !== null) {
      await tx.user.update({ where: { id: before.userId }, data: { isActive: active, sessionVersion: { increment: 1 } } });
    }
    return toRow(await loadTarget(tx, actor, id), actor);
  });
}

/**
 * Soft delete: history (orders, audit) keeps pointing at the rows.
 * The login is deactivated and its username renamed (`<u>#deleted-<id>`) so it can be reused.
 */
export async function deleteEmployee(db: Db, actor: AuthUser, id: number): Promise<void> {
  assertPermission(actor, "employees.manage");
  try {
    await deleteEmployeeTx(db, actor, id);
  } catch (e) {
    if (isUniqueViolation(e)) throw new DomainError(USERNAME_DELETE_CLASH);
    throw e;
  }
}

async function deleteEmployeeTx(db: Db, actor: AuthUser, id: number): Promise<void> {
  await inTx(db, async (tx) => {
    const before = await loadTarget(tx, actor, id);
    if (isSelf(actor, before)) throw new DomainError("You cannot delete your own account");
    assertCanManage(actor, before);
    await assertNotLastAdmin(tx, before);
    const now = new Date();
    await tx.employee.update({ where: { id }, data: { deletedAt: now, isActive: false } });
    if (before.user) {
      await tx.user.update({
        where: { id: before.user.id },
        data: {
          deletedAt: now,
          isActive: false,
          sessionVersion: { increment: 1 },
          // "#" is outside USERNAME_RE, so no live username can collide.
          username: `${before.user.username}#deleted-${before.user.id}`,
        },
      });
    }
  });
}
