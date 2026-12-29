import { beforeEach, describe, expect, it, vi } from "vitest";
import { DomainError } from "@/server/errors";

const m = vi.hoisted(() => ({
  requirePermission: vi.fn(),
  createExpense: vi.fn(),
  updateExpense: vi.fn(),
  deleteExpense: vi.fn(),
  saveReceipt: vi.fn(),
  removeMediaFile: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/rbac/guard", async () => ({
  ...(await vi.importActual<typeof import("@/lib/rbac/check")>("@/lib/rbac/check")),
  requirePermission: m.requirePermission,
  requireAnyPermission: vi.fn(),
}));
vi.mock("@/server/expenses/expenses", () => ({
  createExpense: m.createExpense,
  updateExpense: m.updateExpense,
  deleteExpense: m.deleteExpense,
}));
vi.mock("@/server/uploads", () => ({ saveReceipt: m.saveReceipt, removeMediaFile: m.removeMediaFile }));

const { createExpenseAction, updateExpenseAction, deleteExpenseAction } = await import("@/app/(admin)/admin/expenses/actions");
const USER = { id: 1, branchId: 1, permissions: ["expenses.manage"] };
const URL1 = "/media/receipts/new.pdf";

function form(extra: Record<string, string | File> = {}) {
  const fd = new FormData();
  const base: Record<string, string | File> = {
    idempotencyKey: "11111111-1111-4111-8111-111111111111",
    categoryId: "3",
    amount: "120.50",
    date: "2032-01-01",
    paymentMethod: "CASH",
    paidFromRegister: "true",
    note: "gas bill",
    ...extra,
  };
  for (const [k, v] of Object.entries(base)) fd.set(k, v);
  return fd;
}
const pdf = () => new File(["%PDF-1.4"], "b.pdf", { type: "application/pdf" });

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset();
  m.requirePermission.mockResolvedValue(USER);
  m.saveReceipt.mockResolvedValue(URL1);
});

describe("expense actions", () => {
  it("create parses the form and passes the key through", async () => {
    m.createExpense.mockImplementation(async (_db, _u, input) => ({ id: 9, attachment: input.attachment }));
    const r = await createExpenseAction(form());
    expect(r.ok).toBe(true);
    expect(m.requirePermission).toHaveBeenCalledWith("expenses.manage");
    expect(m.createExpense).toHaveBeenCalledWith({}, USER, {
      idempotencyKey: "11111111-1111-4111-8111-111111111111",
      categoryId: 3,
      amount: "120.50",
      date: "2032-01-01",
      paymentMethod: "CASH",
      paidFromRegister: true,
      note: "gas bill",
      attachment: null,
    });
  });

  it("create with a receipt stores it; a replay that ignores it removes the new file", async () => {
    m.createExpense.mockResolvedValueOnce({ id: 9, attachment: URL1 });
    await createExpenseAction(form({ receipt: pdf() }));
    expect(m.createExpense.mock.calls[0][2].attachment).toBe(URL1);
    expect(m.removeMediaFile).not.toHaveBeenCalled();
    m.createExpense.mockResolvedValueOnce({ id: 9, attachment: "/media/receipts/old.pdf" });
    await createExpenseAction(form({ receipt: pdf() }));
    expect(m.removeMediaFile).toHaveBeenCalledWith(URL1);
  });

  it("a failed save removes the stored receipt and returns the error", async () => {
    m.createExpense.mockRejectedValueOnce(new DomainError("Open your shift first", "paidFromRegister"));
    const r = await createExpenseAction(form({ receipt: pdf() }));
    expect(r).toEqual({ ok: false, error: "Open your shift first", fieldErrors: { paidFromRegister: "Open your shift first" } });
    expect(m.removeMediaFile).toHaveBeenCalledWith(URL1);
  });

  it("update: removeReceipt clears, no flag keeps", async () => {
    m.updateExpense.mockResolvedValue({ id: 4, attachment: null });
    await updateExpenseAction(form({ id: "4", removeReceipt: "true" }));
    expect(m.updateExpense.mock.calls[0][2]).toMatchObject({ id: 4, attachment: null });
    await updateExpenseAction(form({ id: "4" }));
    expect(m.updateExpense.mock.calls[1][2].attachment).toBeUndefined();
  });

  it("delete needs expenses.delete", async () => {
    m.deleteExpense.mockResolvedValue(undefined);
    expect((await deleteExpenseAction({ id: 4 })).ok).toBe(true);
    expect(m.requirePermission).toHaveBeenCalledWith("expenses.delete");
  });
});
