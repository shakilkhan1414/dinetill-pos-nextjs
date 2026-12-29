import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { authorizeCredentials, type AuthUser } from "@/lib/auth/login";
import { verifyPassword } from "@/lib/auth/password";
import { refreshAuthToken } from "@/lib/auth/token";
import { ForbiddenError, loadAuthUser } from "@/lib/rbac/check";
import { ROLE_PERMISSIONS } from "@/lib/rbac/permissions";
import { DomainError } from "@/server/errors";
import {
  createEmployee,
  deleteEmployee,
  getEmployee,
  listEmployees,
  setEmployeeActive,
  updateEmployee,
} from "@/server/employees/employees";
import {
  changeRole,
  listAssignableRoles,
  resetPassword,
} from "@/server/employees/users";
import { resetTestDb } from "../reset";

let admin: AuthUser;
let manager: AuthUser;
let cashier: AuthUser;
const roles: Record<string, number> = {};

const IP = "127.0.0.1";
const login = (username: string, password: string, now?: Date) =>
  authorizeCredentials({ username, password, ip: IP }, now, prisma);

async function expectDomainError(p: Promise<unknown>, message: string | RegExp, field?: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  if (typeof message === "string") expect((err as DomainError).message).toBe(message);
  else expect((err as DomainError).message).toMatch(message);
  if (field !== undefined) expect((err as DomainError).field).toBe(field);
}

async function expectForbidden(p: Promise<unknown>) {
  await expect(p).rejects.toBeInstanceOf(ForbiddenError);
}

const base = { maxDiscountPercent: "5" };
let seq = 0;
const uname = (p = "emp") => `${p}${++seq}`;
const PW = "Secret@123";

beforeAll(async () => {
  await resetTestDb();
  const load = async (u: string) => (await loadAuthUser((await prisma.user.findUniqueOrThrow({ where: { username: u } })).id))!;
  admin = await load("admin");
  manager = await load("manager");
  cashier = await load("cashier");
  for (const r of await prisma.role.findMany()) roles[r.name] = r.id;
});

afterAll(async () => {
  await resetTestDb();
  await prisma.$disconnect();
});

describe("createEmployee", () => {
  it("creates an employee without an account", async () => {
    const row = await createEmployee(prisma, admin, { ...base, name: "  Kitchen   Helper ", designation: "Helper" });
    expect(row).toMatchObject({ name: "Kitchen Helper", designation: "Helper", isActive: true, account: null, salary: "0.00" });
  });

  it("creates employee + user in one go; the new user can log in with role permissions", async () => {
    const username = uname("Cash");
    const row = await createEmployee(prisma, admin, {
      ...base,
      name: "New Cashier",
      salary: "12000",
      joinDate: "2026-02-01",
      account: { username: `  ${username.toUpperCase()} `, password: PW, roleId: roles.CASHIER },
    });
    expect(row.account).toMatchObject({ username: username.toLowerCase(), roleName: "CASHIER", isActive: true });
    expect(row.joinDate).toBe("2026-02-01");
    expect(row.salary).toBe("12000.00");
    const res = await login(username.toLowerCase(), PW);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.user.role).toBe("CASHIER");
      expect([...res.user.permissions].sort()).toEqual([...ROLE_PERMISSIONS.CASHIER].sort());
      expect(res.user.branchId).toBe(admin.branchId);
    }
    const u = await prisma.user.findUniqueOrThrow({ where: { username: username.toLowerCase() } });
    expect(u.passwordHash).not.toContain(PW);
    expect(await verifyPassword(PW, u.passwordHash)).toBe(true);
    expect(u.name).toBe("New Cashier");
  });

  it("a MANAGER account gets manager permissions", async () => {
    const username = uname("mgr");
    await createEmployee(prisma, admin, { ...base, name: "Mgr Two", account: { username, password: PW, roleId: roles.MANAGER } });
    const res = await login(username, PW);
    expect(res.ok && [...res.user.permissions].sort()).toEqual([...ROLE_PERMISSIONS.MANAGER].sort());
  });

  it("rejects a duplicate username case-insensitively", async () => {
    await expectDomainError(
      createEmployee(prisma, admin, { ...base, name: "Dup", account: { username: "CASHIER", password: PW, roleId: roles.CASHIER } }),
      "This username is already taken",
      "account.username",
    );
    expect(await prisma.employee.count({ where: { name: "Dup" } })).toBe(0);
  });

  it("rejects passwords that are too short (settings min) or longer than 72 bytes", async () => {
    await prisma.shopSettings.update({ where: { branchId: admin.branchId }, data: { passwordMinLength: 10 } });
    try {
      await expectDomainError(
        createEmployee(prisma, admin, { ...base, name: "Shorty", account: { username: uname(), password: "Abc@1234", roleId: roles.CASHIER } }),
        "Password must be at least 10 characters",
        "account.password",
      );
    } finally {
      await prisma.shopSettings.update({ where: { branchId: admin.branchId }, data: { passwordMinLength: 8 } });
    }
    await expectDomainError(
      createEmployee(prisma, admin, { ...base, name: "Longy", account: { username: uname(), password: "৳".repeat(25), roleId: roles.CASHIER } }),
      "Password is too long (at most 72 bytes)",
      "account.password",
    );
    expect(await prisma.employee.count({ where: { name: { in: ["Shorty", "Longy"] } } })).toBe(0);
  });

  it("a manager may only create floor staff accounts", async () => {
    await expectDomainError(
      createEmployee(prisma, manager, { ...base, name: "Sneaky", account: { username: uname(), password: PW, roleId: roles.MANAGER } }),
      "Only a super admin can assign this role",
      "account.roleId",
    );
    await expectDomainError(
      createEmployee(prisma, manager, { ...base, name: "Sneaky", account: { username: uname(), password: PW, roleId: roles.SUPER_ADMIN } }),
      "Only a super admin can assign this role",
      "account.roleId",
    );
    const ok = await createEmployee(prisma, manager, {
      ...base,
      name: "Mgr Made",
      account: { username: uname(), password: PW, roleId: roles.CASHIER },
    });
    expect(ok.account?.roleName).toBe("CASHIER");
    expect((await listAssignableRoles(prisma, manager)).map((r) => r.name)).toEqual(["CASHIER", "KITCHEN"]);
    expect((await listAssignableRoles(prisma, admin)).map((r) => r.name).sort()).toEqual(["CASHIER", "KITCHEN", "MANAGER", "SUPER_ADMIN"]);
  });

  it("caps maxDiscountPercent at 10 for non-super-admins; super admin may go higher", async () => {
    await expectDomainError(
      createEmployee(prisma, manager, { name: "Greedy", maxDiscountPercent: "15" }),
      "Discount limit can be at most 10%",
      "maxDiscountPercent",
    );
    const row = await createEmployee(prisma, admin, { name: "Generous", maxDiscountPercent: "15" });
    expect(row.maxDiscountPercent).toBe("15.00");
    // A manager editing other fields keeps an existing higher limit.
    const edited = await updateEmployee(prisma, manager, row.id, { name: "Generous Two", maxDiscountPercent: "15.00" });
    expect(edited.maxDiscountPercent).toBe("15.00");
  });

  it("a manager cannot set salary and never sees it", async () => {
    await expectDomainError(
      createEmployee(prisma, manager, { ...base, name: "Paid", salary: "5000" }),
      "You are not allowed to set salary",
      "salary",
    );
    const row = await createEmployee(prisma, admin, { ...base, name: "Salaried", salary: "25000" });
    expect(row.salary).toBe("25000.00");
    const asManager = await listEmployees(prisma, manager, { search: "Salaried" });
    expect(asManager).toHaveLength(1);
    expect(asManager[0].salary).toBeNull();
    expect((await getEmployee(prisma, manager, row.id)).salary).toBeNull();
    // Manager edit without salary leaves it alone.
    await updateEmployee(prisma, manager, row.id, { ...base, name: "Salaried" });
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: row.id } })).salary.toFixed(2)).toBe("25000.00");
  });

  it("requires employees.manage", async () => {
    await expectForbidden(createEmployee(prisma, cashier, { ...base, name: "Nope" }));
    await expectForbidden(listEmployees(prisma, cashier, {}));
  });
});

describe("list / update", () => {
  it("filters by search, status and role; never returns secrets", async () => {
    const all = await listEmployees(prisma, admin, {});
    expect(all.length).toBeGreaterThan(3);
    expect(JSON.stringify(all)).not.toMatch(/\$2[aby]\$|passwordHash/);
    const managers = await listEmployees(prisma, admin, { roleId: roles.MANAGER });
    expect(managers.every((e) => e.account?.roleName === "MANAGER")).toBe(true);
    await createEmployee(prisma, admin, { ...base, name: "Searchable Sam", account: { username: uname(), password: PW, roleId: roles.MANAGER } });
    const found = await listEmployees(prisma, admin, { search: "searchable s" });
    expect(found.map((e) => e.name)).toEqual(["Searchable Sam"]);
  });

  it("updating the name syncs the user name", async () => {
    const username = uname();
    const row = await createEmployee(prisma, admin, { ...base, name: "Old Name", account: { username, password: PW, roleId: roles.CASHIER } });
    await updateEmployee(prisma, admin, row.id, { ...base, name: "New Name", phone: "01700000000" });
    expect((await prisma.user.findUniqueOrThrow({ where: { username } })).name).toBe("New Name");
  });

  it("a manager cannot edit a manager or super admin employee", async () => {
    const adminEmp = await prisma.employee.findFirstOrThrow({ where: { userId: admin.id } });
    await expectForbidden(updateEmployee(prisma, manager, adminEmp.id, { ...base, name: "Hacked" }));
  });
});

describe("deactivation (RF4)", () => {
  it("deactivating an employee deactivates the user: login fails, loadAuthUser null, live token dropped", async () => {
    const username = uname();
    const row = await createEmployee(prisma, admin, { ...base, name: "Leaver", account: { username, password: PW, roleId: roles.CASHIER } });
    const res = await login(username, PW);
    expect(res.ok).toBe(true);
    const authUser = res.ok ? res.user : null;
    const out = await setEmployeeActive(prisma, admin, row.id, false);
    expect(out.isActive).toBe(false);
    expect(out.account?.isActive).toBe(false);
    expect((await login(username, PW)).ok).toBe(false);
    expect(await loadAuthUser(authUser!.id, prisma)).toBeNull();
    // A live session token is rejected at its next refresh.
    expect(await refreshAuthToken({ authUser: authUser!, refreshedAt: 0 }, Date.now(), prisma)).toBeNull();
    // Reactivation restores login.
    await setEmployeeActive(prisma, admin, row.id, true);
    expect((await login(username, PW)).ok).toBe(true);
  });

  it("refuses self-deactivation and self-delete", async () => {
    const own = await prisma.employee.findFirstOrThrow({ where: { userId: manager.id } });
    await expectDomainError(setEmployeeActive(prisma, manager, own.id, false), "You cannot deactivate your own account");
    await expectDomainError(deleteEmployee(prisma, manager, own.id), "You cannot delete your own account");
  });

  it("refuses to deactivate, delete or demote the last active super admin", async () => {
    const adminEmp = await prisma.employee.findFirstOrThrow({ where: { userId: admin.id } });
    const boss = await createEmployee(prisma, admin, {
      ...base,
      name: "Boss Two",
      account: { username: uname("boss"), password: PW, roleId: roles.SUPER_ADMIN },
    });
    // Two active super admins: one may be deactivated.
    await setEmployeeActive(prisma, admin, boss.id, false);
    // Now `admin` is the last one; another actor with full permissions cannot remove them.
    const actor: AuthUser = { ...admin, id: boss.account!.userId };
    await expectDomainError(setEmployeeActive(prisma, actor, adminEmp.id, false), "The last active super admin cannot be removed");
    await expectDomainError(deleteEmployee(prisma, actor, adminEmp.id), "The last active super admin cannot be removed");
    await expectDomainError(changeRole(prisma, actor, adminEmp.id, roles.MANAGER), "The last active super admin cannot be removed");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).isActive).toBe(true);
    // With boss back, deactivating the original admin is allowed again.
    await setEmployeeActive(prisma, admin, boss.id, true);
    const bossActor = (await loadAuthUser(boss.account!.userId, prisma))!;
    await setEmployeeActive(prisma, bossActor, adminEmp.id, false);
    await setEmployeeActive(prisma, bossActor, adminEmp.id, true);
  });

  it("two super admins deactivating each other concurrently: exactly one succeeds", async () => {
    const x = await createEmployee(prisma, admin, { ...base, name: "Race X", account: { username: uname("rx"), password: PW, roleId: roles.SUPER_ADMIN } });
    const y = await createEmployee(prisma, admin, { ...base, name: "Race Y", account: { username: uname("ry"), password: PW, roleId: roles.SUPER_ADMIN } });
    const others = await prisma.user.findMany({
      where: { role: { name: "SUPER_ADMIN" }, isActive: true, id: { notIn: [x.account!.userId, y.account!.userId] } },
      select: { id: true },
    });
    const otherIds = others.map((o) => o.id);
    await prisma.user.updateMany({ where: { id: { in: otherIds } }, data: { isActive: false } });
    try {
      const xa = (await loadAuthUser(x.account!.userId, prisma))!;
      const ya = (await loadAuthUser(y.account!.userId, prisma))!;
      const results = await Promise.allSettled([setEmployeeActive(prisma, xa, y.id, false), setEmployeeActive(prisma, ya, x.id, false)]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const active = await prisma.user.count({ where: { role: { name: "SUPER_ADMIN" }, isActive: true, deletedAt: null } });
      expect(active).toBeGreaterThanOrEqual(1);
    } finally {
      await prisma.user.updateMany({ where: { id: { in: otherIds } }, data: { isActive: true } });
    }
  });

  it("soft delete keeps history, frees the username and blocks login", async () => {
    const username = uname();
    const row = await createEmployee(prisma, admin, { ...base, name: "Gone", account: { username, password: PW, roleId: roles.CASHIER } });
    await deleteEmployee(prisma, admin, row.id);
    const e = await prisma.employee.findUniqueOrThrow({ where: { id: row.id } });
    expect(e.deletedAt).not.toBeNull();
    const u = await prisma.user.findUniqueOrThrow({ where: { id: row.account!.userId } });
    expect(u.deletedAt).not.toBeNull();
    expect(u.username).toBe(`${username}#deleted-${u.id}`);
    expect(u.isActive).toBe(false);
    expect((await login(username, PW)).ok).toBe(false);
    expect((await listEmployees(prisma, admin, {})).some((x) => x.id === row.id)).toBe(false);
    // Username can be reused.
    const again = await createEmployee(prisma, admin, { ...base, name: "Gone Again", account: { username, password: PW, roleId: roles.CASHIER } });
    expect(again.account?.username).toBe(username);
  });
});

describe("roles and passwords", () => {
  it("only a super admin changes roles; nobody changes their own", async () => {
    const username = uname();
    const row = await createEmployee(prisma, admin, { ...base, name: "Promotable", account: { username, password: PW, roleId: roles.CASHIER } });
    await expectForbidden(changeRole(prisma, manager, row.id, roles.MANAGER));
    await expectForbidden(changeRole(prisma, manager, row.id, roles.CASHIER));
    const out = await changeRole(prisma, admin, row.id, roles.MANAGER);
    expect(out.account?.roleName).toBe("MANAGER");
    const res = await login(username, PW);
    expect(res.ok && res.user.role).toBe("MANAGER");
    const own = await prisma.employee.findFirstOrThrow({ where: { userId: admin.id } });
    await expectDomainError(changeRole(prisma, admin, own.id, roles.MANAGER), "You cannot change your own role");
  });

  it("reset password: validates, clears lockout, old password fails, new works", async () => {
    const username = uname();
    const row = await createEmployee(prisma, admin, { ...base, name: "Locked Out", account: { username, password: PW, roleId: roles.CASHIER } });
    for (let i = 0; i < 5; i++) await login(username, "wrong-password");
    expect((await login(username, PW)).ok).toBe(false); // locked
    const locked = await prisma.user.findUniqueOrThrow({ where: { username } });
    expect(locked.lockedUntil).not.toBeNull();
    expect((await getEmployee(prisma, admin, row.id)).account?.locked).toBe(true);

    await expectDomainError(resetPassword(prisma, admin, row.id, "short"), /at least/, "password");
    await expectDomainError(resetPassword(prisma, admin, row.id, "x".repeat(73)), "Password is too long (at most 72 bytes)", "password");

    await resetPassword(prisma, manager, row.id, "Brand@New99"); // cashiers cannot change their own password, so no forced change
    const u = await prisma.user.findUniqueOrThrow({ where: { username } });
    expect(u.mustChangePassword).toBe(false);
    expect(u.failedLoginCount).toBe(0);
    expect(u.lockedUntil).toBeNull();
    expect((await login(username, PW)).ok).toBe(false);
    expect((await login(username, "Brand@New99")).ok).toBe(true);
  });

  it("a manager cannot reset a super admin's password", async () => {
    const own = await prisma.employee.findFirstOrThrow({ where: { userId: admin.id } });
    await expectForbidden(resetPassword(prisma, manager, own.id, "Whatever@123"));
  });
});

describe("owner accounts are managed only by owners (P8-R6)", () => {
  it("a custom role with roles.manage + employees.manage cannot act on a SUPER_ADMIN; a SUPER_ADMIN can", async () => {
    const delegateRole = await prisma.role.create({
      data: {
        name: "DELEGATE_P8R6",
        permissions: { create: ["dashboard.view", "roles.manage", "employees.manage", "orders.refund"].map((key) => ({ permission: { connect: { key } } })) },
      },
    });
    const d = await createEmployee(prisma, admin, { ...base, name: "Delegate", account: { username: uname("dlg"), password: PW, roleId: delegateRole.id } });
    const delegate = (await loadAuthUser(d.account!.userId, prisma))!;
    expect(delegate.permissions).toEqual(expect.arrayContaining(["roles.manage", "employees.manage"]));
    const owner = await createEmployee(prisma, admin, { ...base, name: "Co-owner", account: { username: uname("own"), password: PW, roleId: roles.SUPER_ADMIN } });

    // All five operations on the owner account are refused.
    await expectForbidden(updateEmployee(prisma, delegate, owner.id, { ...base, name: "Taken over" }));
    await expectForbidden(resetPassword(prisma, delegate, owner.id, "Takeover@123"));
    await expectForbidden(setEmployeeActive(prisma, delegate, owner.id, false));
    await expectForbidden(deleteEmployee(prisma, delegate, owner.id));
    await expectForbidden(changeRole(prisma, delegate, owner.id, roles.MANAGER));
    const untouched = await prisma.user.findUniqueOrThrow({ where: { id: owner.account!.userId }, include: { role: true } });
    expect(untouched).toMatchObject({ name: "Co-owner", isActive: true, deletedAt: null });
    expect(untouched.role.name).toBe("SUPER_ADMIN");
    expect(await verifyPassword(PW, untouched.passwordHash)).toBe(true);
    // Nor can it hand out SUPER_ADMIN (P8-R5), while other accounts stay manageable.
    const m = await createEmployee(prisma, admin, { ...base, name: "Some Manager", account: { username: uname("mgr"), password: PW, roleId: roles.MANAGER } });
    await expect(changeRole(prisma, delegate, m.id, roles.SUPER_ADMIN)).rejects.toBeInstanceOf(DomainError);
    await updateEmployee(prisma, delegate, m.id, { ...base, name: "Some Manager 2" });
    await resetPassword(prisma, delegate, m.id, "Reset@12345");

    // A SUPER_ADMIN actor may do all of it (subject to the self / last-admin guards).
    await updateEmployee(prisma, admin, owner.id, { ...base, name: "Co-owner 2" });
    await resetPassword(prisma, admin, owner.id, "Owner@12345");
    expect((await changeRole(prisma, admin, owner.id, roles.MANAGER)).account?.roleName).toBe("MANAGER");
    expect((await changeRole(prisma, admin, owner.id, roles.SUPER_ADMIN)).account?.roleName).toBe("SUPER_ADMIN");
    expect((await setEmployeeActive(prisma, admin, owner.id, false)).isActive).toBe(false);
    await deleteEmployee(prisma, admin, owner.id);
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: owner.id } })).deletedAt).not.toBeNull();
    // The owner guards still apply to the SUPER_ADMIN themself.
    const own = await prisma.employee.findFirstOrThrow({ where: { userId: admin.id } });
    await expectDomainError(deleteEmployee(prisma, admin, own.id), "You cannot delete your own account");

    await deleteEmployee(prisma, admin, d.id);
    await deleteEmployee(prisma, admin, m.id);
  });
});
