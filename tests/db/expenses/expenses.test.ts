import { randomUUID } from "node:crypto";
import { ZodError } from "zod";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { customRange } from "@/lib/dates";
import { ForbiddenError, loadAuthUser } from "@/lib/rbac/check";
import type { AuthUser } from "@/lib/auth/login";
import { getDashboard } from "@/server/analytics/dashboard";
import { DomainError } from "@/server/errors";
import {
  createExpense,
  deleteExpense,
  expenseSummary,
  exportExpensesCsv,
  getExpense,
  listExpenses,
  updateExpense,
} from "@/server/expenses/expenses";
import {
  EXPENSE_CATEGORY_INVALID,
  EXPENSE_DATE_FUTURE,
  EXPENSE_LOCKED_CLOSED,
  EXPENSE_LOCKED_OTHER,
  EXPENSE_NOT_FOUND,
  EXPENSE_SHIFT_CLOSED,
  type CreateExpenseInput,
} from "@/server/expenses/schemas";
import { OPEN_SHIFT_FIRST } from "@/server/pos/schemas";
import { recordCashMovement } from "@/server/register/transactions";
import { openShift } from "@/server/pos/shifts";
import { resetTestDb } from "../reset";

/** Fixed "now" in Dhaka 2032-03-15 so dates and dashboard ranges are isolated. */
const NOW = new Date("2032-03-15T06:00:00Z");
const DAY = "2032-03-15";

let admin: AuthUser;
let manager: AuthUser;
let cashier: AuthUser;
let branchId: number;
let registerId: number;
let rent: number;
let gas: number;

async function user(username: string): Promise<AuthUser> {
  const id = (await prisma.user.findUniqueOrThrow({ where: { username } })).id;
  return (await loadAuthUser(id, prisma))!;
}
const category = async (name: string) => (await prisma.expenseCategory.findUniqueOrThrow({ where: { name } })).id;

async function rejection(p: Promise<unknown>): Promise<unknown> {
  return p.then(
    () => null,
    (e: unknown) => e,
  );
}
async function expectDomainError(p: Promise<unknown>, message: string) {
  const err = await rejection(p);
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).message).toBe(message);
}

const expense = (extra: Partial<CreateExpenseInput> = {}): CreateExpenseInput => ({
  idempotencyKey: randomUUID(),
  categoryId: rent,
  amount: "1500.00",
  date: DAY,
  paymentMethod: "CASH",
  paidFromRegister: false,
  ...extra,
});

/** Closes every OPEN session (Task 2 owns closeShift; tests only need the status). */
async function closeAllShifts() {
  await prisma.cashRegisterSession.updateMany({ where: { status: "OPEN" }, data: { status: "CLOSED", closedAt: NOW } });
}
const cashTxns = (expenseId: number) => prisma.cashRegisterTransaction.findMany({ where: { expenseId } });

beforeAll(async () => {
  await resetTestDb();
  admin = await user("admin");
  manager = await user("manager");
  cashier = await user("cashier");
  branchId = admin.branchId;
  registerId = (await prisma.cashRegister.findFirstOrThrow({ where: { branchId } })).id;
  rent = await category("Shop rent");
  gas = await category("Gas");
});

beforeEach(closeAllShifts);

afterAll(async () => {
  await resetTestDb();
});

describe("createExpense", () => {
  it("records an expense on the Dhaka date with an audit entry", async () => {
    const e = await createExpense(prisma, admin, expense({ amount: "250.5", note: "  March rent part  " }), NOW);
    expect(e).toMatchObject({
      categoryId: rent,
      categoryName: "Shop rent",
      amount: "250.50",
      date: DAY,
      paymentMethod: "CASH",
      paidFromRegister: false,
      note: "March rent part",
      register: null,
      locked: false,
      deleted: false,
    });
    const row = await prisma.expense.findUniqueOrThrow({ where: { id: e.id } });
    expect(row.date.toISOString()).toBe(customRange(DAY, DAY).start.toISOString());
    expect(row.branchId).toBe(branchId);
  });

  it("cash paid from the register → CASH_EXPENSE on the acting user's open shift", async () => {
    const shift = await openShift(prisma, admin, { registerId, openingBalance: "1000" });
    const e = await createExpense(prisma, admin, expense({ amount: "120.00", paidFromRegister: true }), NOW);
    const txns = await cashTxns(e.id);
    expect(txns).toHaveLength(1);
    expect(txns[0]).toMatchObject({ sessionId: shift.id, type: "CASH_EXPENSE", userId: admin.id });
    expect(txns[0].amount.toFixed(2)).toBe("120.00");
    expect(e.register).toMatchObject({ sessionId: shift.id, status: "OPEN", mine: true });
    expect(e.locked).toBe(false);
  });

  it("RF2: paid from the register with no open shift → 'Open your shift first', nothing written", async () => {
    // Another user's open shift does not count.
    await openShift(prisma, manager, { registerId, openingBalance: "0" });
    const before = await prisma.expense.count();
    await expectDomainError(createExpense(prisma, admin, expense({ paidFromRegister: true }), NOW), OPEN_SHIFT_FIRST);
    expect(await prisma.expense.count()).toBe(before);
  });

  it("paid from the register must be cash", async () => {
    const err = await rejection(createExpense(prisma, admin, expense({ paymentMethod: "BKASH", paidFromRegister: true }), NOW));
    expect(err).toBeInstanceOf(ZodError);
  });

  it("rejects future dates, inactive categories and non-positive amounts", async () => {
    await expectDomainError(createExpense(prisma, admin, expense({ date: "2032-03-16" }), NOW), EXPENSE_DATE_FUTURE);
    const off = await prisma.expenseCategory.create({ data: { name: "Old stuff", isActive: false } });
    await expectDomainError(createExpense(prisma, admin, expense({ categoryId: off.id }), NOW), EXPENSE_CATEGORY_INVALID);
    expect(await rejection(createExpense(prisma, admin, expense({ amount: "0" }), NOW))).toBeInstanceOf(ZodError);
    expect(await rejection(createExpense(prisma, admin, expense({ amount: "-5" }), NOW))).toBeInstanceOf(ZodError);
    expect(await rejection(createExpense(prisma, admin, expense({ amount: "1.005" }), NOW))).toBeInstanceOf(ZodError);
  });

  it("requires expenses.manage (cashier forbidden)", async () => {
    expect(await rejection(createExpense(prisma, cashier, expense(), NOW))).toBeInstanceOf(ForbiddenError);
  });

  it("idempotent by key: a repeat returns the first expense", async () => {
    await openShift(prisma, admin, { registerId, openingBalance: "0" });
    const input = expense({ amount: "77.00", paidFromRegister: true });
    const a = await createExpense(prisma, admin, input, NOW);
    const b = await createExpense(prisma, admin, { ...input, amount: "999.00" }, NOW);
    expect(b.id).toBe(a.id);
    expect(b.amount).toBe("77.00");
    expect((await prisma.expense.findUniqueOrThrow({ where: { id: a.id } })).idempotencyKey).toBe(input.idempotencyKey);
    expect(await cashTxns(a.id)).toHaveLength(1);
  });

  it("idempotent under concurrency: 5 parallel submits → one expense, one register row", async () => {
    await openShift(prisma, admin, { registerId, openingBalance: "0" });
    const input = expense({ amount: "33.00", paidFromRegister: true, note: `concurrent ${randomUUID()}` });
    const results = await Promise.all(Array.from({ length: 5 }, () => createExpense(prisma, admin, input, NOW)));
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(await prisma.expense.count({ where: { note: input.note } })).toBe(1);
    expect(await cashTxns(results[0].id)).toHaveLength(1);
  });
});

describe("lock order (register session before User)", () => {
  it("register expenses racing with deposits by the same user all commit, none is lost", async () => {
    await openShift(prisma, admin, { registerId, openingBalance: "0" });
    const tag = randomUUID();
    const jobs: Promise<unknown>[] = [];
    for (let i = 0; i < 6; i++) {
      jobs.push(createExpense(prisma, admin, expense({ amount: "10.00", paidFromRegister: true, note: `${tag} #${i}` }), NOW));
      jobs.push(recordCashMovement(prisma, admin, { type: "DEPOSIT", amount: "5.00", reason: `race ${tag} ${i}`, idempotencyKey: randomUUID() }, NOW));
    }
    const settled = await Promise.allSettled(jobs);
    expect(settled.filter((r) => r.status === "rejected")).toEqual([]);
    expect(await prisma.expense.count({ where: { note: { startsWith: tag } } })).toBe(6);
    expect(await prisma.cashRegisterTransaction.count({ where: { note: { startsWith: "race " + tag } } })).toBe(6);
  });
});

describe("updateExpense", () => {
  it("edits fields of an unbooked expense, audited before/after", async () => {
    const e = await createExpense(prisma, admin, expense(), NOW);
    const u = await updateExpense(
      prisma,
      admin,
      { id: e.id, categoryId: gas, amount: "1600", date: "2032-03-14", paymentMethod: "CARD", paidFromRegister: false, note: "fixed" },
      NOW,
    );
    expect(u).toMatchObject({ categoryId: gas, amount: "1600.00", date: "2032-03-14", paymentMethod: "CARD", note: "fixed" });
  });

  it("booked to the user's open shift: a new amount adjusts the register row in place", async () => {
    const shift = await openShift(prisma, admin, { registerId, openingBalance: "0" });
    const e = await createExpense(prisma, admin, expense({ amount: "100.00", paidFromRegister: true }), NOW);
    const [txn] = await cashTxns(e.id);
    await updateExpense(prisma, admin, { id: e.id, categoryId: rent, amount: "140.00", date: DAY, paymentMethod: "CASH", paidFromRegister: true }, NOW);
    const after = await cashTxns(e.id);
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(txn.id);
    expect(after[0].sessionId).toBe(shift.id);
    expect(after[0].amount.toFixed(2)).toBe("140.00");
  });

  it("unticking 'paid from register' on the own open shift removes the register row; ticking books it", async () => {
    await openShift(prisma, admin, { registerId, openingBalance: "0" });
    const e = await createExpense(prisma, admin, expense({ amount: "50.00", paidFromRegister: true }), NOW);
    const base = { id: e.id, categoryId: rent, amount: "50.00", date: DAY, paymentMethod: "CASH" as const };
    await updateExpense(prisma, admin, { ...base, paidFromRegister: false }, NOW);
    expect(await cashTxns(e.id)).toHaveLength(0);
    await updateExpense(prisma, admin, { ...base, paidFromRegister: true }, NOW);
    expect(await cashTxns(e.id)).toHaveLength(1);
  });

  it("ticking 'paid from register' without an open shift → 'Open your shift first'", async () => {
    const e = await createExpense(prisma, admin, expense(), NOW);
    await expectDomainError(
      updateExpense(prisma, admin, { id: e.id, categoryId: rent, amount: "1500", date: DAY, paymentMethod: "CASH", paidFromRegister: true }, NOW),
      OPEN_SHIFT_FIRST,
    );
  });

  it("RF5: booked to a closed shift → amount and register payment locked; other fields still editable", async () => {
    const shift = await openShift(prisma, admin, { registerId, openingBalance: "0" });
    const e = await createExpense(prisma, admin, expense({ amount: "200.00", paidFromRegister: true }), NOW);
    await closeAllShifts();
    const base = { id: e.id, categoryId: rent, amount: "200.00", date: DAY, paymentMethod: "CASH" as const, paidFromRegister: true };
    await expectDomainError(updateExpense(prisma, admin, { ...base, amount: "250.00" }, NOW), EXPENSE_LOCKED_CLOSED);
    await expectDomainError(updateExpense(prisma, admin, { ...base, date: "2032-03-14" }, NOW), EXPENSE_LOCKED_CLOSED);
    await expectDomainError(updateExpense(prisma, admin, { ...base, paidFromRegister: false }, NOW), EXPENSE_LOCKED_CLOSED);
    await expectDomainError(
      updateExpense(prisma, admin, { ...base, paymentMethod: "CARD", paidFromRegister: false }, NOW),
      EXPENSE_LOCKED_CLOSED,
    );
    const [txn] = await cashTxns(e.id);
    expect(txn.amount.toFixed(2)).toBe("200.00");
    expect(txn.sessionId).toBe(shift.id);

    const u = await updateExpense(prisma, admin, { ...base, categoryId: gas, note: "re-filed" }, NOW);
    expect(u).toMatchObject({ categoryId: gas, note: "re-filed", amount: "200.00", locked: true });
    expect(u.register).toMatchObject({ status: "CLOSED", mine: false });
  });

  it("booked to another cashier's open shift → amount and delete refused; note still editable", async () => {
    await openShift(prisma, manager, { registerId, openingBalance: "0" });
    const e = await createExpense(prisma, manager, expense({ amount: "60.00", paidFromRegister: true }), NOW);
    await expectDomainError(
      updateExpense(prisma, admin, { id: e.id, categoryId: rent, amount: "65.00", date: DAY, paymentMethod: "CASH", paidFromRegister: true }, NOW),
      EXPENSE_LOCKED_OTHER,
    );
    await expectDomainError(deleteExpense(prisma, admin, e.id, NOW), EXPENSE_LOCKED_OTHER);
    expect(await cashTxns(e.id)).toHaveLength(1);
    const u = await updateExpense(prisma, admin, { id: e.id, categoryId: gas, amount: "60.00", date: DAY, paymentMethod: "CASH", paidFromRegister: true, note: "ok" }, NOW);
    expect(u).toMatchObject({ categoryId: gas, note: "ok", locked: true });
  });

  it("a key from another branch → not found (never another branch's expense)", async () => {
    const other = await prisma.branch.create({ data: { code: "EXP3", name: "Other 3" } });
    const key = randomUUID();
    const foreign = await prisma.expense.create({
      data: { branchId: other.id, categoryId: rent, amount: "10", date: NOW, createdById: admin.id, idempotencyKey: key },
    });
    await expectDomainError(createExpense(prisma, admin, expense({ idempotencyKey: key }), NOW), EXPENSE_NOT_FOUND);
    await prisma.expense.delete({ where: { id: foreign.id } });
    await prisma.branch.delete({ where: { id: other.id } });
  });

  it("not found across branches or after delete", async () => {
    const other = await prisma.branch.create({ data: { code: "EXP2", name: "Other" } });
    const foreign = await prisma.expense.create({
      data: { branchId: other.id, categoryId: rent, amount: "10", date: NOW, createdById: admin.id },
    });
    const input = { id: foreign.id, categoryId: rent, amount: "11", date: DAY, paymentMethod: "CASH" as const, paidFromRegister: false };
    await expectDomainError(updateExpense(prisma, admin, input, NOW), EXPENSE_NOT_FOUND);
    expect(await getExpense(prisma, admin, foreign.id)).toBeNull();
    await prisma.expense.delete({ where: { id: foreign.id } });
    await prisma.branch.delete({ where: { id: other.id } });
  });
});

describe("deleteExpense", () => {
  it("requires expenses.delete (manager forbidden)", async () => {
    const e = await createExpense(prisma, manager, expense(), NOW);
    expect(await rejection(deleteExpense(prisma, manager, e.id, NOW))).toBeInstanceOf(ForbiddenError);
    expect((await prisma.expense.findUniqueOrThrow({ where: { id: e.id } })).deletedAt).toBeNull();
  });

  it("soft delete hides it from the list and totals; deleting twice → not found", async () => {
    const day = "2032-03-01";
    const keep = await createExpense(prisma, admin, expense({ date: day, amount: "10.00" }), NOW);
    const gone = await createExpense(prisma, admin, expense({ date: day, amount: "90.00", categoryId: gas }), NOW);
    await deleteExpense(prisma, admin, gone.id, NOW);
    const row = await prisma.expense.findUniqueOrThrow({ where: { id: gone.id } });
    expect(row.deletedAt).not.toBeNull();
    const list = await listExpenses(prisma, admin, { from: day, to: day });
    expect(list.rows.map((r) => r.id)).toEqual([keep.id]);
    expect(list.total).toBe(1);
    expect(list.totalAmount).toBe("10.00");
    expect(list.byCategory).toEqual([{ categoryId: rent, name: "Shop rent", amount: "10.00", count: 1 }]);
    await expectDomainError(deleteExpense(prisma, admin, gone.id, NOW), EXPENSE_NOT_FOUND);
  });

  it("booked to an open shift → the register row is removed too", async () => {
    await openShift(prisma, admin, { registerId, openingBalance: "0" });
    const e = await createExpense(prisma, admin, expense({ amount: "45.00", paidFromRegister: true }), NOW);
    await deleteExpense(prisma, admin, e.id, NOW);
    expect(await cashTxns(e.id)).toHaveLength(0);
  });

  it("booked to a closed shift → 'Shift already closed — record a deposit instead'", async () => {
    await openShift(prisma, admin, { registerId, openingBalance: "0" });
    const e = await createExpense(prisma, admin, expense({ amount: "45.00", paidFromRegister: true }), NOW);
    await closeAllShifts();
    await expectDomainError(deleteExpense(prisma, admin, e.id, NOW), EXPENSE_SHIFT_CLOSED);
    expect(await cashTxns(e.id)).toHaveLength(1);
    expect((await prisma.expense.findUniqueOrThrow({ where: { id: e.id } })).deletedAt).toBeNull();
  });
});

describe("listExpenses / summary / export", () => {
  const D1 = "2032-02-10";
  const D2 = "2032-02-11";
  const D3 = "2032-01-20";
  let ids: number[] = [];

  beforeAll(async () => {
    ids = [
      (await createExpense(prisma, admin, expense({ date: D1, amount: "100.00", note: "Landlord February" }), NOW)).id,
      (await createExpense(prisma, admin, expense({ date: D1, amount: "20.25", categoryId: gas, paymentMethod: "BKASH", note: "=HYPERLINK(\"x\")" }), NOW)).id,
      (await createExpense(prisma, admin, expense({ date: D2, amount: "30.00", categoryId: gas }), NOW)).id,
      (await createExpense(prisma, admin, expense({ date: D3, amount: "5.00" }), NOW)).id,
    ];
  });

  it("filters by range, category, method and search (case-insensitive, note or category)", async () => {
    const feb = await listExpenses(prisma, admin, { from: D1, to: D2 });
    expect(feb.total).toBe(3);
    expect(feb.totalAmount).toBe("150.25");
    expect(feb.rows[0].date).toBe(D2); // newest first
    expect(feb.byCategory).toEqual([
      { categoryId: rent, name: "Shop rent", amount: "100.00", count: 1 },
      { categoryId: gas, name: "Gas", amount: "50.25", count: 2 },
    ]);
    expect((await listExpenses(prisma, admin, { from: D1, to: D2, categoryId: gas })).totalAmount).toBe("50.25");
    expect((await listExpenses(prisma, admin, { from: D1, to: D2, method: "BKASH" })).rows.map((r) => r.id)).toEqual([ids[1]]);
    expect((await listExpenses(prisma, admin, { search: "landlord" })).rows.map((r) => r.id)).toEqual([ids[0]]);
    expect((await listExpenses(prisma, admin, { from: D1, to: D2, search: "GAS" })).total).toBe(2);
    const paged = await listExpenses(prisma, admin, { from: D3, to: D2, page: 2, pageSize: 25 });
    expect(paged.rows).toHaveLength(0);
    expect(paged.total).toBe(4);
  });

  it("summary by day and by month", async () => {
    expect(await expenseSummary(prisma, admin, { from: D3, to: D2 }, "daily")).toEqual([
      { period: D2, amount: "30.00", count: 1 },
      { period: D1, amount: "120.25", count: 2 },
      { period: D3, amount: "5.00", count: 1 },
    ]);
    expect(await expenseSummary(prisma, admin, { from: D3, to: D2 }, "monthly")).toEqual([
      { period: "2032-02", amount: "150.25", count: 3 },
      { period: "2032-01", amount: "5.00", count: 1 },
    ]);
  });

  it("CSV export: header, rows, total, formula-safe text", async () => {
    const { csv, truncated } = await exportExpensesCsv(prisma, admin, { from: D1, to: D2 });
    expect(truncated).toBe(false);
    expect(csv.startsWith("\uFEFFDate,Expense #,Category,Amount")).toBe(true);
    const lines = csv.trim().split("\r\n");
    expect(lines).toHaveLength(5);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(lines.at(-1)).toBe("Total,,,150.25,,,,,");
    expect(await rejection(exportExpensesCsv(prisma, cashier, {}))).toBeInstanceOf(ForbiddenError);
  });

  it("list requires expenses.manage", async () => {
    expect(await rejection(listExpenses(prisma, cashier, {}))).toBeInstanceOf(ForbiddenError);
  });
});

describe("dashboard expenses KPI", () => {
  it("equals Σ non-deleted expenses in range", async () => {
    const day = "2032-03-05";
    const range = customRange(day, day);
    const a = await createExpense(prisma, admin, expense({ date: day, amount: "300.10" }), NOW);
    await createExpense(prisma, admin, expense({ date: day, amount: "49.90", categoryId: gas }), NOW);
    const del = await createExpense(prisma, admin, expense({ date: day, amount: "1000.00" }), NOW);
    await deleteExpense(prisma, admin, del.id, NOW);
    // Outside the range: ignored.
    await createExpense(prisma, admin, expense({ date: "2032-03-06", amount: "7.00" }), NOW);
    const dash = await getDashboard(prisma, admin, range, NOW);
    expect(dash.kpis.expenses).toBe("350.00");
    const list = await listExpenses(prisma, admin, { from: day, to: day });
    expect(list.totalAmount).toBe(dash.kpis.expenses);
    expect(a.id).toBeGreaterThan(0);
  });
});
