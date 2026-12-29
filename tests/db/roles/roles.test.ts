import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { AuthUser } from "@/lib/auth/login";
import { refreshAuthToken, sessionUserFrom } from "@/lib/auth/token";
import { ForbiddenError, loadAuthUser } from "@/lib/rbac/check";
import { PERMISSIONS, ROLE_PERMISSIONS, type PermissionKey } from "@/lib/rbac/permissions";
import { DomainError } from "@/server/errors";
import { changeRole, listAssignableRoles } from "@/server/employees/users";
import { createEmployee } from "@/server/employees/employees";
import { ROLE_NOT_ALLOWED } from "@/server/employees/schemas";
import { createRole, deleteRole, getRole, listRoles, updateRole } from "@/server/roles/roles";
import {
  GRANT_ROLES_MANAGE,
  grantNotHeldMessage,
  OWN_ROLES_MANAGE,
  RESERVED_NAME,
  ROLE_NAME_TAKEN,
  SUPER_ADMIN_READ_ONLY,
  SYSTEM_ROLE_DELETE,
  SYSTEM_ROLE_RENAME,
  roleChangeWarnings,
  roleInUseMessage,
} from "@/server/roles/schemas";
import { resetTestDb } from "../reset";

let admin: AuthUser;
let manager: AuthUser;
const roleId: Record<string, number> = {};

const load = async (username: string) =>
  (await loadAuthUser((await prisma.user.findUniqueOrThrow({ where: { username } })).id, prisma))!;

async function expectDomainError(p: Promise<unknown>, message: string) {
  const err = await p.then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).message).toBe(message);
}

const keysOf = async (id: number) =>
  (await prisma.rolePermission.findMany({ where: { roleId: id }, include: { permission: true } })).map((r) => r.permission.key).sort();

beforeAll(async () => {
  await resetTestDb();
  admin = await load("admin");
  manager = await load("manager");
  for (const r of await prisma.role.findMany()) roleId[r.name] = r.id;
});

afterAll(async () => {
  await resetTestDb();
  await prisma.$disconnect();
});

describe("permissions", () => {
  it("a manager (no roles.manage) is forbidden from every roles function", async () => {
    await expect(listRoles(prisma, manager)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getRole(prisma, manager, roleId.CASHIER)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createRole(prisma, manager, { name: "Cook", permissionKeys: [] })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(updateRole(prisma, manager, roleId.CASHIER, { permissionKeys: [] })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(deleteRole(prisma, manager, roleId.CASHIER)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await keysOf(roleId.CASHIER)).toEqual([...ROLE_PERMISSIONS.CASHIER].sort());
  });
});

describe("listRoles / getRole", () => {
  it("lists built-ins first with grants, counts and flags", async () => {
    const rows = await listRoles(prisma, admin);
    expect(rows.slice(0, 3).map((r) => r.name)).toEqual(["SUPER_ADMIN", "MANAGER", "CASHIER"]);
    const sa = rows[0];
    expect(sa).toMatchObject({ readOnly: true, isSystem: true, isOwn: true, userCount: 1 });
    expect(sa.permissionKeys).toEqual([...ROLE_PERMISSIONS.SUPER_ADMIN]);
    expect(rows[2]).toMatchObject({ readOnly: false, isOwn: false, permissionKeys: ROLE_PERMISSIONS.CASHIER });
    expect(await getRole(prisma, admin, 999_999)).toBeNull();
  });
});

describe("SUPER_ADMIN is read-only (RF3)", () => {
  it("cannot change its permissions, rename or delete it", async () => {
    const id = roleId.SUPER_ADMIN;
    await expectDomainError(updateRole(prisma, admin, id, { permissionKeys: [...PERMISSIONS].filter((k) => k !== "roles.manage") }), SUPER_ADMIN_READ_ONLY);
    await expectDomainError(updateRole(prisma, admin, id, { name: "Owner", permissionKeys: [...PERMISSIONS] }), SUPER_ADMIN_READ_ONLY);
    await expectDomainError(updateRole(prisma, admin, id, { permissionKeys: [...PERMISSIONS], description: "x" }), SUPER_ADMIN_READ_ONLY);
    await expectDomainError(deleteRole(prisma, admin, id), SUPER_ADMIN_READ_ONLY);
    expect(await keysOf(id)).toEqual([...ROLE_PERMISSIONS.SUPER_ADMIN].sort());
    expect((await prisma.role.findUniqueOrThrow({ where: { id } })).name).toBe("SUPER_ADMIN");
  });

  it("even a custom role holding roles.manage cannot touch SUPER_ADMIN", async () => {
    const r = await createRole(prisma, admin, { name: "Co Owner", permissionKeys: ["dashboard.view", "roles.manage"] });
    const coOwner: AuthUser = { ...admin, id: admin.id, role: r.name, permissions: r.permissionKeys };
    await expectDomainError(updateRole(prisma, coOwner, roleId.SUPER_ADMIN, { permissionKeys: ["roles.manage"] }), SUPER_ADMIN_READ_ONLY);
    await deleteRole(prisma, admin, r.id);
  });
});

describe("built-in MANAGER / CASHIER", () => {
  it("permissions can change but the name cannot and they cannot be deleted", async () => {
    await expectDomainError(updateRole(prisma, admin, roleId.MANAGER, { name: "Boss", permissionKeys: ROLE_PERMISSIONS.MANAGER }), SYSTEM_ROLE_RENAME);
    await expectDomainError(deleteRole(prisma, admin, roleId.CASHIER), SYSTEM_ROLE_DELETE);
    // Same name (any spacing) is not a rename.
    const row = await updateRole(prisma, admin, roleId.CASHIER, { name: "CASHIER", permissionKeys: ["pos.sell", "orders.view_own"] });
    expect(row.permissionKeys).toEqual(["pos.sell", "orders.view_own"]);
    await updateRole(prisma, admin, roleId.CASHIER, { permissionKeys: ROLE_PERMISSIONS.CASHIER });
  });
});

describe("custom roles", () => {
  it("full CRUD; reserved and duplicate names refused", async () => {
    const r = await createRole(prisma, admin, { name: "  Shift   lead ", description: "Evenings", permissionKeys: ["pos.sell", "pos.sell", "orders.view_all"] });
    expect(r).toMatchObject({ name: "Shift lead", description: "Evenings", isSystem: false, readOnly: false, userCount: 0 });
    expect(r.permissionKeys).toEqual(["pos.sell", "orders.view_all"]);

    await expectDomainError(createRole(prisma, admin, { name: "shift LEAD", permissionKeys: [] }), ROLE_NAME_TAKEN);
    await expectDomainError(createRole(prisma, admin, { name: "super admin", permissionKeys: [] }), RESERVED_NAME);
    await expectDomainError(createRole(prisma, admin, { name: "Manager", permissionKeys: [] }), RESERVED_NAME);
    await expectDomainError(createRole(prisma, admin, { name: "Super-Admin", permissionKeys: [] }), RESERVED_NAME);
    await expectDomainError(updateRole(prisma, admin, r.id, { name: "cashier", permissionKeys: [] }), RESERVED_NAME);
    await expect(createRole(prisma, admin, { name: "Bad", permissionKeys: ["nope" as PermissionKey] })).rejects.toThrow();

    const u = await updateRole(prisma, admin, r.id, { name: "Shift supervisor", permissionKeys: ["pos.sell"] });
    expect(u).toMatchObject({ name: "Shift supervisor", permissionKeys: ["pos.sell"] });

    // A no-op update is fine.
    await updateRole(prisma, admin, r.id, { permissionKeys: ["pos.sell"] });

    await deleteRole(prisma, admin, r.id);
    expect(await prisma.role.findUnique({ where: { id: r.id } })).toBeNull();
    expect(await prisma.rolePermission.count({ where: { roleId: r.id } })).toBe(0);
  });

  it("refuses to delete a role while accounts (even removed ones) have it", async () => {
    const r = await createRole(prisma, admin, { name: "Helper", permissionKeys: ["pos.sell"] });
    const cashierUser = await prisma.user.findUniqueOrThrow({ where: { username: "cashier" } });
    const emp = await prisma.employee.findUniqueOrThrow({ where: { userId: cashierUser.id } });
    await changeRole(prisma, admin, emp.id, r.id);
    await expectDomainError(deleteRole(prisma, admin, r.id), roleInUseMessage(1));
    await prisma.user.update({ where: { id: cashierUser.id }, data: { deletedAt: new Date() } });
    expect((await getRole(prisma, admin, r.id))!.userCount).toBe(0);
    await expectDomainError(deleteRole(prisma, admin, r.id), roleInUseMessage(1));
    await prisma.user.update({ where: { id: cashierUser.id }, data: { deletedAt: null, roleId: roleId.CASHIER } });
    await deleteRole(prisma, admin, r.id);
  });
});

describe("own roles.manage", () => {
  it("cannot remove roles.manage from one's own role", async () => {
    const r = await createRole(prisma, admin, { name: "Owner two", permissionKeys: ["dashboard.view", "roles.manage", "employees.manage"] });
    const mgrUser = await prisma.user.findUniqueOrThrow({ where: { username: "manager" } });
    await prisma.user.update({ where: { id: mgrUser.id }, data: { roleId: r.id } });
    const actor = (await loadAuthUser(mgrUser.id, prisma))!;
    expect(actor.permissions).toContain("roles.manage");
    await expectDomainError(updateRole(prisma, actor, r.id, { permissionKeys: ["dashboard.view", "employees.manage"] }), OWN_ROLES_MANAGE);
    expect(await keysOf(r.id)).toContain("roles.manage");
    // Other changes to the own role are fine as long as roles.manage stays.
    await updateRole(prisma, actor, r.id, { permissionKeys: ["dashboard.view", "roles.manage"] });
    // Someone else's role may lose it (admin's own role is SUPER_ADMIN).
    await updateRole(prisma, admin, r.id, { permissionKeys: ["dashboard.view"] });
    await prisma.user.update({ where: { id: mgrUser.id }, data: { roleId: roleId.MANAGER } });
    await deleteRole(prisma, admin, r.id);
  });
});

describe("delegated roles.manage cannot escalate (P8-R5)", () => {
  it("a non-super-admin roles manager may only grant keys it holds, never roles.manage", async () => {
    const held: PermissionKey[] = ["dashboard.view", "roles.manage", "employees.manage", "pos.sell", "reports.sales"];
    const r = await createRole(prisma, admin, { name: "Delegate", permissionKeys: held });
    const mgrUser = await prisma.user.findUniqueOrThrow({ where: { username: "manager" } });
    await prisma.user.update({ where: { id: mgrUser.id }, data: { roleId: r.id } });
    const delegate = (await loadAuthUser(mgrUser.id, prisma))!;
    const emp = async (u: string) => prisma.employee.findUniqueOrThrow({ where: { userId: (await prisma.user.findUniqueOrThrow({ where: { username: u } })).id } });

    // Cannot add settings.manage (not held) to MANAGER.
    await expectDomainError(
      updateRole(prisma, delegate, roleId.MANAGER, { permissionKeys: [...ROLE_PERMISSIONS.MANAGER, "settings.manage"] }),
      grantNotHeldMessage(["Shop settings"]),
    );
    // Cannot add a missing key to its own role.
    await expectDomainError(updateRole(prisma, delegate, r.id, { permissionKeys: [...held, "stock.manage"] }), grantNotHeldMessage(["Manage stock"]));
    // Cannot grant roles.manage to another role, nor create a role with it or with unheld keys.
    await expectDomainError(updateRole(prisma, delegate, roleId.CASHIER, { permissionKeys: [...ROLE_PERMISSIONS.CASHIER, "roles.manage"] }), GRANT_ROLES_MANAGE);
    await expectDomainError(createRole(prisma, delegate, { name: "Sneaky", permissionKeys: ["roles.manage"] }), GRANT_ROLES_MANAGE);
    await expectDomainError(createRole(prisma, delegate, { name: "Sneaky", permissionKeys: ["pos.sell", "reports.financial"] }), grantNotHeldMessage(["Financial reports"]));
    expect(await prisma.role.count({ where: { name: "Sneaky" } })).toBe(0);
    expect(await keysOf(roleId.MANAGER)).toEqual([...ROLE_PERMISSIONS.MANAGER].sort());

    // Removing keys and granting held keys still work.
    await updateRole(prisma, delegate, roleId.MANAGER, { permissionKeys: ROLE_PERMISSIONS.MANAGER.filter((k) => k !== "orders.refund") });
    await updateRole(prisma, delegate, roleId.CASHIER, { permissionKeys: [...ROLE_PERMISSIONS.CASHIER, "reports.sales"] });
    const ok = await createRole(prisma, delegate, { name: "Counter plus", permissionKeys: ["pos.sell", "dashboard.view"] });
    // A key the target already has may stay even if the delegate lacks it (only additions are checked).
    await updateRole(prisma, delegate, roleId.MANAGER, { permissionKeys: ROLE_PERMISSIONS.MANAGER.filter((k) => k !== "orders.refund" && k !== "pos.sell") });

    // Cannot assign SUPER_ADMIN via changeRole or a new account; other roles fine.
    await expectDomainError(changeRole(prisma, delegate, (await emp("cashier")).id, roleId.SUPER_ADMIN), ROLE_NOT_ALLOWED);
    expect((await listAssignableRoles(prisma, delegate)).map((x) => x.name)).not.toContain("SUPER_ADMIN");
    await expectDomainError(
      createEmployee(prisma, delegate, { name: "New Owner", maxDiscountPercent: "0", account: { username: "newowner", password: "Secret@1234", roleId: roleId.SUPER_ADMIN } }),
      ROLE_NOT_ALLOWED,
    );
    await changeRole(prisma, delegate, (await emp("cashier")).id, ok.id);
    await changeRole(prisma, delegate, (await emp("cashier")).id, roleId.CASHIER);

    // SUPER_ADMIN can do all of it.
    await updateRole(prisma, admin, roleId.MANAGER, { permissionKeys: [...ROLE_PERMISSIONS.MANAGER, "settings.manage", "roles.manage"] });
    await updateRole(prisma, admin, roleId.MANAGER, { permissionKeys: ROLE_PERMISSIONS.MANAGER });
    await updateRole(prisma, admin, roleId.CASHIER, { permissionKeys: ROLE_PERMISSIONS.CASHIER });
    expect((await listAssignableRoles(prisma, admin)).map((x) => x.name)).toContain("SUPER_ADMIN");
    const cashierEmp = await emp("cashier");
    await changeRole(prisma, admin, cashierEmp.id, roleId.SUPER_ADMIN);
    await changeRole(prisma, admin, cashierEmp.id, roleId.CASHIER);

    await prisma.user.update({ where: { id: mgrUser.id }, data: { roleId: roleId.MANAGER } });
    await deleteRole(prisma, admin, ok.id);
    await deleteRole(prisma, admin, r.id);
  });
});

describe("effect on the next request", () => {
  it("a permission change is seen by the next loadAuthUser and revokes the role's other sessions", async () => {
    const before = await load("manager");
    expect(before.permissions).not.toContain("settings.manage");
    const sv = (await prisma.user.findUniqueOrThrow({ where: { id: before.id } })).sessionVersion;
    const token = { authUser: before, refreshedAt: 0, sv };
    const adminSv = (await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).sessionVersion;
    await updateRole(prisma, admin, roleId.MANAGER, { permissionKeys: [...ROLE_PERMISSIONS.MANAGER, "settings.manage"] });
    const after = await load("manager");
    expect(after.permissions).toContain("settings.manage");
    // The manager's existing session is revoked (sessionVersion bumped in the same tx) …
    expect(await refreshAuthToken(token, 60_001, prisma)).toBeNull();
    expect(await sessionUserFrom({ authUser: before, sv }, prisma)).toBeNull();
    // … a new sign-in sees the new grants; the actor (not on the role) is untouched.
    const sv2 = (await prisma.user.findUniqueOrThrow({ where: { id: before.id } })).sessionVersion;
    expect(sv2).toBe(sv + 1);
    expect((await sessionUserFrom({ authUser: before, sv: sv2 }, prisma))!.permissions).toContain("settings.manage");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).sessionVersion).toBe(adminSv);
    await updateRole(prisma, admin, roleId.MANAGER, { permissionKeys: ROLE_PERMISSIONS.MANAGER });
    expect((await load("manager")).permissions).not.toContain("settings.manage");
  });
});

describe("roleChangeWarnings", () => {
  it("warns when CASHIER loses pos.sell", () => {
    expect(roleChangeWarnings("CASHIER", ["pos.sell"], [])).toContain("Cashiers will no longer be able to sell at the POS.");
    expect(roleChangeWarnings("MANAGER", ROLE_PERMISSIONS.MANAGER, ROLE_PERMISSIONS.MANAGER)).toEqual([]);
  });
});
