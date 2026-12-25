import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { ForbiddenError, assertPermission } from "@/lib/rbac/check";
import { PERMISSIONS, type PermissionKey } from "@/lib/rbac/permissions";
import { DomainError } from "@/server/errors";
import {
  GRANT_ROLES_MANAGE,
  OWN_ROLES_MANAGE,
  PERMISSION_INFO,
  ROLE_IN_USE,
  RESERVED_NAME,
  ROLE_NAME_TAKEN,
  ROLE_NOT_FOUND,
  SUPER_ADMIN,
  SUPER_ADMIN_READ_ONLY,
  SYSTEM_ROLE_DELETE,
  SYSTEM_ROLE_RENAME,
  createRoleInput,
  grantNotHeldMessage,
  isReservedRoleName,
  roleInUseMessage,
  updateRoleInput,
  type CreateRoleInput,
  type UpdateRoleInput,
} from "./schemas";

/*
 * Roles & permissions editor. Every function asserts `roles.manage`, runs its
 * writes in one transaction (role row locked) and audits there.
 *
 * Lock-out rules: SUPER_ADMIN is read-only (always every permission; the seed
 * re-asserts that too); built-in MANAGER/CASHIER keep their names and cannot
 * be deleted; a role with accounts cannot be deleted; nobody can remove
 * `roles.manage` from their own role. Changes apply on the user's next request
 * (`loadAuthUser` reads the grants fresh). A grant change also bumps the
 * sessionVersion of every other account on the role in the same transaction,
 * so their sessions (and JWT snapshots used by the proxy) end at once; the
 * actor keeps theirs (their own checks read the grants fresh anyway).
 */

export type Db = PrismaClient | Prisma.TransactionClient;

export type RoleRow = {
  id: number;
  name: string;
  description: string | null;
  isSystem: boolean;
  /** SUPER_ADMIN: nothing about it can be changed. */
  readOnly: boolean;
  permissionKeys: PermissionKey[];
  /** Live (not removed) accounts with this role, any branch. */
  userCount: number;
  /** The acting user's own role. */
  isOwn: boolean;
};


function inTx<T>(db: Db, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return "$transaction" in db ? db.$transaction(fn) : fn(db);
}

const roleInclude = {
  permissions: { select: { permission: { select: { key: true } } } },
  _count: { select: { users: { where: { deletedAt: null } } } },
} satisfies Prisma.RoleInclude;
type LoadedRole = Prisma.RoleGetPayload<{ include: typeof roleInclude }>;

const catalogOrder = (keys: string[]): PermissionKey[] =>
  PERMISSIONS.filter((k) => keys.includes(k));

function toRow(r: LoadedRole, actor: AuthUser): RoleRow {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    isSystem: r.isSystem,
    readOnly: r.name === SUPER_ADMIN,
    permissionKeys: catalogOrder(r.permissions.map((p) => p.permission.key)),
    userCount: r._count.users,
    isOwn: r.name === actor.role,
  };
}

/** Locks the role row (serialises edits/deletes against each other and against new accounts). */
async function lockRole(tx: Prisma.TransactionClient, id: number): Promise<LoadedRole> {
  if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647) throw new DomainError(ROLE_NOT_FOUND);
  const locked = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM \`Role\` WHERE id = ${id} FOR UPDATE`;
  if (locked.length === 0) throw new DomainError(ROLE_NOT_FOUND);
  return tx.role.findUniqueOrThrow({ where: { id }, include: roleInclude });
}

async function permissionIds(tx: Prisma.TransactionClient, keys: readonly PermissionKey[]): Promise<number[]> {
  const rows = await tx.permission.findMany({ where: { key: { in: [...keys] } }, select: { id: true } });
  if (rows.length !== keys.length) throw new DomainError("Unknown permission — run the database seed first");
  return rows.map((r) => r.id);
}

async function assertNameFree(tx: Prisma.TransactionClient, name: string, exceptId?: number) {
  if (isReservedRoleName(name)) throw new DomainError(RESERVED_NAME, "name");
  // The column collation is case-insensitive, so this also catches "cook" vs "Cook".
  const clash = await tx.role.findFirst({ where: { name, ...(exceptId ? { NOT: { id: exceptId } } : {}) }, select: { id: true } });
  if (clash) throw new DomainError(ROLE_NAME_TAKEN, "name");
}

/** A concurrent insert of the same name surfaces as P2002: same message as the pre-check. */
async function nameClashSafe<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new DomainError(ROLE_NAME_TAKEN, "name");
    throw e;
  }
}

/**
 * P8-R5, delegated `roles.manage` must not escalate: unless the actor's role
 * (read from the DB now) is SUPER_ADMIN, every key being added must already be
 * held by the actor's own role, and `roles.manage` can never be granted.
 * Removing keys is always allowed (subject to the own-role rule).
 */
async function assertCanGrant(tx: Prisma.TransactionClient, actor: AuthUser, added: readonly string[]) {
  if (added.length === 0) return;
  const me = await tx.user.findUnique({
    where: { id: actor.id },
    select: { role: { select: { name: true, permissions: { select: { permission: { select: { key: true } } } } } } },
  });
  if (!me) throw new ForbiddenError();
  if (me.role.name === SUPER_ADMIN) return;
  if (added.includes("roles.manage")) throw new DomainError(GRANT_ROLES_MANAGE, "permissionKeys");
  const held = new Set(me.role.permissions.map((p) => p.permission.key));
  const notHeld = catalogOrder(added.filter((k) => !held.has(k)));
  if (notHeld.length) throw new DomainError(grantNotHeldMessage(notHeld.map((k) => PERMISSION_INFO[k].label)), "permissionKeys");
}

/* --------------------------------------------------------------- queries */

export async function listRoles(db: Db, actor: AuthUser): Promise<RoleRow[]> {
  assertPermission(actor, "roles.manage");
  const roles = await db.role.findMany({ include: roleInclude });
  // Built-ins first in their natural order, then custom roles A–Z.
  const rank = (n: string) => {
    const i = ["SUPER_ADMIN", "MANAGER", "CASHIER"].indexOf(n);
    return i === -1 ? 3 : i;
  };
  return roles.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name)).map((r) => toRow(r, actor));
}

export async function getRole(db: Db, actor: AuthUser, id: number): Promise<RoleRow | null> {
  assertPermission(actor, "roles.manage");
  if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647) return null;
  const r = await db.role.findUnique({ where: { id }, include: roleInclude });
  return r ? toRow(r, actor) : null;
}

/* ------------------------------------------------------------- mutations */

export async function createRole(db: Db, actor: AuthUser, input: CreateRoleInput): Promise<RoleRow> {
  assertPermission(actor, "roles.manage");
  const data = createRoleInput.parse(input);
  return nameClashSafe(() =>
    inTx(db, async (tx) => {
      await assertNameFree(tx, data.name);
      await assertCanGrant(tx, actor, data.permissionKeys);
      const ids = await permissionIds(tx, data.permissionKeys);
      const role = await tx.role.create({
        data: {
          name: data.name,
          description: data.description ?? null,
          isSystem: false,
          permissions: { create: ids.map((permissionId) => ({ permissionId })) },
        },
        include: roleInclude,
      });
      return toRow(role, actor);
    }),
  );
}

export async function updateRole(db: Db, actor: AuthUser, id: number, input: UpdateRoleInput): Promise<RoleRow> {
  assertPermission(actor, "roles.manage");
  const data = updateRoleInput.parse(input);
  return nameClashSafe(() =>
    inTx(db, async (tx) => {
      const role = await lockRole(tx, id);
      if (role.name === SUPER_ADMIN) throw new DomainError(SUPER_ADMIN_READ_ONLY);
      const name = data.name ?? role.name;
      if (name !== role.name) {
        if (role.isSystem) throw new DomainError(SYSTEM_ROLE_RENAME, "name");
        await assertNameFree(tx, name, role.id);
      }
      // Own role = the role on the actor's account right now (not the session snapshot).
      const me = await tx.user.findUnique({ where: { id: actor.id }, select: { roleId: true } });
      if (me?.roleId === role.id && !data.permissionKeys.includes("roles.manage")) {
        throw new DomainError(OWN_ROLES_MANAGE, "permissionKeys");
      }

      const beforeKeys = role.permissions.map((p) => p.permission.key);
      const afterKeys: string[] = data.permissionKeys;
      const added = afterKeys.filter((k) => !beforeKeys.includes(k)).sort();
      const removed = beforeKeys.filter((k) => !afterKeys.includes(k)).sort();
      const description = data.description === undefined ? role.description : data.description;
      if (!added.length && !removed.length && name === role.name && description === role.description) return toRow(role, actor);
      await assertCanGrant(tx, actor, added);

      const ids = await permissionIds(tx, data.permissionKeys);
      await tx.rolePermission.deleteMany({ where: { roleId: role.id, permissionId: { notIn: ids } } });
      await tx.rolePermission.createMany({ data: ids.map((permissionId) => ({ roleId: role.id, permissionId })), skipDuplicates: true });
      const updated = await tx.role.update({ where: { id: role.id }, data: { name, description }, include: roleInclude });
      if (added.length || removed.length) {
        await tx.user.updateMany({ where: { roleId: role.id, NOT: { id: actor.id } }, data: { sessionVersion: { increment: 1 } } });
      }
      return toRow(updated, actor);
    }),
  );
}

export async function deleteRole(db: Db, actor: AuthUser, id: number): Promise<void> {
  assertPermission(actor, "roles.manage");
  await inUseSafe(() => inTx(db, async (tx) => {
    const role = await lockRole(tx, id);
    if (role.name === SUPER_ADMIN) throw new DomainError(SUPER_ADMIN_READ_ONLY);
    if (role.isSystem) throw new DomainError(SYSTEM_ROLE_DELETE);
    // Removed (soft-deleted) accounts still reference the role.
    const users = await tx.user.count({ where: { roleId: role.id } });
    if (users > 0) throw new DomainError(roleInUseMessage(users));
    await tx.role.delete({ where: { id: role.id } }); // RolePermission rows cascade
  }));
}

/** An account inserted concurrently still references the role: FK failure (P2003) → "role in use". */
async function inUseSafe<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") throw new DomainError(ROLE_IN_USE);
    throw e;
  }
}
