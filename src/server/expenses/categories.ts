import { Prisma } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { assertPermission } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { inTx, type Db, type Tx } from "@/server/pos/db";
import { isUniqueViolation } from "@/server/pos/orders";
import {
  EXPENSE_CATEGORY_NAME_TAKEN,
  EXPENSE_CATEGORY_NOT_FOUND,
  expenseCategoryInput,
  type ExpenseCategoryInput,
} from "./schemas";

/**
 * Expense categories (shared by every branch). Names are unique
 * case-insensitively (the utf8mb4_unicode_ci unique index, checked first for a
 * friendly message). A category in use is deactivated, never deleted, so past
 * expenses keep it.
 */

const PERMISSION = "expenses.manage" as const;

export type ExpenseCategoryRow = { id: number; name: string; isActive: boolean; expenseCount: number };

const select = {
  id: true,
  name: true,
  isActive: true,
  _count: { select: { expenses: { where: { deletedAt: null } } } },
} as const;

type Selected = { id: number; name: string; isActive: boolean; _count: { expenses: number } };
const toRow = (c: Selected): ExpenseCategoryRow => ({ id: c.id, name: c.name, isActive: c.isActive, expenseCount: c._count.expenses });

async function assertNameFree(tx: Tx, name: string, exceptId?: number) {
  // Case-insensitive through the column collation.
  const clash = await tx.expenseCategory.findFirst({
    where: { name, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
    select: { id: true },
  });
  if (clash) throw new DomainError(EXPENSE_CATEGORY_NAME_TAKEN, "name");
}

/** A P2002 on the name (race between the check and the write) reads as "name taken". */
async function nameRace<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (isUniqueViolation(e)) throw new DomainError(EXPENSE_CATEGORY_NAME_TAKEN, "name");
    throw e;
  }
}

/** Categories by name with their (non-deleted) expense counts; inactive ones only with `includeInactive`. */
export async function listExpenseCategories(
  db: Db,
  user: AuthUser,
  opts: { includeInactive?: boolean } = {},
): Promise<ExpenseCategoryRow[]> {
  assertPermission(user, PERMISSION);
  const rows = await db.expenseCategory.findMany({
    where: opts.includeInactive ? {} : { isActive: true },
    orderBy: { name: "asc" },
    select,
  });
  return rows.map(toRow);
}

export async function createExpenseCategory(db: Db, user: AuthUser, input: ExpenseCategoryInput): Promise<ExpenseCategoryRow> {
  assertPermission(user, PERMISSION);
  const data = expenseCategoryInput.parse(input);
  return nameRace(() =>
    inTx(db, async (tx) => {
      await assertNameFree(tx, data.name);
      const row = toRow(await tx.expenseCategory.create({ data, select }));
      return row;
    }),
  );
}

/** Rename and/or (de)activate. */
export async function updateExpenseCategory(
  db: Db,
  user: AuthUser,
  id: number,
  input: ExpenseCategoryInput,
): Promise<ExpenseCategoryRow> {
  assertPermission(user, PERMISSION);
  const data = expenseCategoryInput.parse(input);
  return nameRace(() =>
    inTx(db, async (tx) => {
      const before = await tx.expenseCategory.findUnique({ where: { id } });
      if (!before) throw new DomainError(EXPENSE_CATEGORY_NOT_FOUND);
      await assertNameFree(tx, data.name, id);
      const row = toRow(await tx.expenseCategory.update({ where: { id }, data, select }));
      return row;
    }),
  );
}

/**
 * Removes a category: deleted when no expense (in any branch, deleted ones
 * included — they still reference it) uses it, otherwise deactivated. An
 * expense added between the check and the delete (FK P2003) also leads to
 * deactivation instead of an error.
 */
export async function removeExpenseCategory(
  db: Db,
  user: AuthUser,
  id: number,
): Promise<{ deleted: boolean; row: ExpenseCategoryRow | null }> {
  assertPermission(user, PERMISSION);
  const deactivate = () =>
    inTx(db, async (tx) => {
      const before = await tx.expenseCategory.findUnique({ where: { id } });
      if (!before) throw new DomainError(EXPENSE_CATEGORY_NOT_FOUND);
      const row = toRow(await tx.expenseCategory.update({ where: { id }, data: { isActive: false }, select }));
      return { deleted: false, row };
    });
  try {
    const deleted = await inTx(db, async (tx) => {
      const before = await tx.expenseCategory.findUnique({ where: { id } });
      if (!before) throw new DomainError(EXPENSE_CATEGORY_NOT_FOUND);
      if ((await tx.expense.count({ where: { categoryId: id } })) > 0) return false;
      await tx.expenseCategory.delete({ where: { id } });
      return true;
    });
    return deleted ? { deleted: true, row: null } : await deactivate();
  } catch (e) {
    // Only retry as a deactivation when we own the transaction (a caller's tx is already failed).
    if (isForeignKeyViolation(e) && "$transaction" in db) return deactivate();
    throw e;
  }
}

function isForeignKeyViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003";
}
