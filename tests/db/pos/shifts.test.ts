import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { loadAuthUser } from "@/lib/rbac/check";
import type { AuthUser } from "@/lib/auth/login";
import { DomainError } from "@/server/errors";
import { getOpenShift, listRegisters, openShift } from "@/server/pos/shifts";
import { canSell } from "../fixtures/actors";
import { resetTestDb } from "../reset";
let cashier: AuthUser;
let manager: AuthUser;
let registerId: number;
let otherBranchRegisterId: number;

async function user(username: string): Promise<AuthUser> {
  const id = (await prisma.user.findUniqueOrThrow({ where: { username } })).id;
  return (await loadAuthUser(id, prisma))!;
}

async function rejection(p: Promise<unknown>): Promise<unknown> {
  return p.then(
    () => null,
    (e: unknown) => e,
  );
}

beforeAll(async () => {
  await resetTestDb();
  cashier = await user("cashier");
  manager = canSell(await user("manager"));
  registerId = (await prisma.cashRegister.findFirstOrThrow({ where: { name: "Counter 1" } })).id;
  const other = await prisma.branch.create({ data: { code: "T2SHIFT", name: "Other branch" } });
  otherBranchRegisterId = (await prisma.cashRegister.create({ data: { branchId: other.id, name: "Other counter" } })).id;
});

afterAll(async () => {
  await resetTestDb();
});

describe("shifts", () => {
  it("lists the branch's active registers", async () => {
    const regs = await listRegisters(prisma, cashier.branchId);
    expect(regs.map((r) => r.name)).toEqual(["Counter 1"]);
  });

  it("has no open shift before opening", async () => {
    expect(await getOpenShift(prisma, cashier)).toBeNull();
  });

  it("opens a shift and returns it from getOpenShift", async () => {
    const opened = await openShift(prisma, cashier, { registerId, openingBalance: "500" });
    expect(opened.registerName).toBe("Counter 1");
    expect(opened.openingBalance).toBe("500.00");
    const current = await getOpenShift(prisma, cashier);
    expect(current).toMatchObject({ id: opened.id, registerId, registerName: "Counter 1", openingBalance: "500.00" });
    // Branch-scoped: the same user seen from another branch has no open shift.
    expect(await getOpenShift(prisma, { ...cashier, branchId: cashier.branchId + 999 })).toBeNull();
  });

  it("opening again while the day is open resumes it: same shift, opening cash untouched", async () => {
    const again = await openShift(prisma, cashier, { registerId, openingBalance: "999" });
    expect(again).toMatchObject({ registerId, openingBalance: "500.00" });
    expect(await prisma.cashRegisterSession.count({ where: { userId: cashier.id, status: "OPEN" } })).toBe(1);
  });

  it("rejects a register another user has open, naming them", async () => {
    const err = await rejection(openShift(prisma, manager, { registerId, openingBalance: "0" }));
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).message).toBe(`Counter 1 is already open (${cashier.name})`);
    expect(await prisma.cashRegisterSession.count({ where: { userId: manager.id, status: "OPEN" } })).toBe(0);
  });

  it("two concurrent opens by one user end in one session", async () => {
    // One OPEN shift per register: the manager uses a second counter.
    const second = (await prisma.cashRegister.create({ data: { branchId: manager.branchId, name: "Counter 2" } })).id;
    const results = await Promise.allSettled([
      openShift(prisma, manager, { registerId: second, openingBalance: "0" }),
      openShift(prisma, manager, { registerId: second, openingBalance: "0" }),
    ]);
    expect(new Set(results.map((r) => (r.status === "fulfilled" ? r.value.id : "failed"))).size).toBe(1);
    expect(await prisma.cashRegisterSession.count({ where: { userId: manager.id, status: "OPEN" } })).toBe(1);
  });

  it("rejects a register from another branch", async () => {
    const admin = canSell(await user("admin"));
    const err = await rejection(openShift(prisma, admin, { registerId: otherBranchRegisterId, openingBalance: "0" }));
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).message).toBe("Till not found");
  });
});
