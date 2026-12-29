"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { runAction, type ActionResult } from "@/server/action";
import {
  createExpenseCategory,
  removeExpenseCategory,
  updateExpenseCategory,
  type ExpenseCategoryRow,
} from "@/server/expenses/categories";
import { createExpense, deleteExpense, updateExpense, type ExpenseView } from "@/server/expenses/expenses";
import { expenseCategoryInput } from "@/server/expenses/schemas";
import { removeMediaFile, saveReceipt } from "@/server/uploads";

const PATH = "/admin/expenses";
const idSchema = z.number().int().positive();

/**
 * Expense form payload (FormData): `idempotencyKey` (create) or `id` (update),
 * `categoryId`, `amount`, `date`, `paymentMethod`, `paidFromRegister`, `note`,
 * optional file `receipt`, optional `removeReceipt`. A new file wins over
 * `removeReceipt`. The services validate everything.
 */
function readForm(fd: FormData) {
  const str = (k: string) => {
    const v = fd.get(k);
    return typeof v === "string" ? v : undefined;
  };
  const num = (k: string) => {
    const v = str(k);
    return v === undefined || v === "" ? Number.NaN : Number(v);
  };
  const raw = fd.get("receipt");
  const file = raw instanceof File && raw.size > 0 ? raw : null;
  return {
    file,
    fields: {
      categoryId: num("categoryId"),
      amount: str("amount") ?? "",
      date: str("date") ?? "",
      paymentMethod: str("paymentMethod") as never,
      paidFromRegister: str("paidFromRegister") === "true",
      note: str("note") ?? null,
      attachment: str("removeReceipt") === "true" ? null : undefined,
    },
    idempotencyKey: str("idempotencyKey") ?? "",
    id: num("id"),
  };
}

/** Stores the new receipt (if any) and runs `save`; the stored file is removed again if `save` fails or did not use it. */
async function withReceipt(
  file: File | null,
  attachment: string | null | undefined,
  save: (attachment: string | null | undefined) => Promise<ExpenseView>,
): Promise<ExpenseView> {
  if (!file) return save(attachment);
  const url = await saveReceipt(file);
  try {
    const view = await save(url);
    // A replayed create (same idempotency key) returns the first expense without this file.
    if (view.attachment !== url) await removeMediaFile(url);
    return view;
  } catch (e) {
    await removeMediaFile(url);
    throw e;
  }
}

const anyForm = z.custom<FormData>((v) => v instanceof FormData, "Invalid form");

export async function createExpenseAction(form: FormData): Promise<ActionResult<ExpenseView>> {
  const result = await runAction({
    permission: "expenses.manage",
    schema: anyForm,
    input: form,
    run: (fd, user) => {
      const { file, fields, idempotencyKey } = readForm(fd);
      return withReceipt(file, fields.attachment ?? undefined, (attachment) =>
        createExpense(prisma, user, { ...fields, attachment: attachment ?? null, idempotencyKey }),
      );
    },
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function updateExpenseAction(form: FormData): Promise<ActionResult<ExpenseView>> {
  const result = await runAction({
    permission: "expenses.manage",
    schema: anyForm,
    input: form,
    run: (fd, user) => {
      const { file, fields, id } = readForm(fd);
      return withReceipt(file, fields.attachment, (attachment) => updateExpense(prisma, user, { ...fields, attachment, id }));
    },
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function deleteExpenseAction(input: { id: number }): Promise<ActionResult<null>> {
  const result = await runAction({
    permission: "expenses.delete",
    schema: z.object({ id: idSchema }),
    input,
    run: async ({ id }, user) => {
      await deleteExpense(prisma, user, id);
      return null;
    },
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function createExpenseCategoryAction(input: { name: string }): Promise<ActionResult<ExpenseCategoryRow>> {
  const result = await runAction({
    permission: "expenses.manage",
    schema: expenseCategoryInput,
    input,
    run: (data, user) => createExpenseCategory(prisma, user, data),
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function updateExpenseCategoryAction(input: {
  id: number;
  name: string;
  isActive: boolean;
}): Promise<ActionResult<ExpenseCategoryRow>> {
  const result = await runAction({
    permission: "expenses.manage",
    schema: expenseCategoryInput.extend({ id: idSchema }),
    input,
    run: ({ id, ...data }, user) => updateExpenseCategory(prisma, user, id, data),
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function removeExpenseCategoryAction(input: { id: number }): Promise<ActionResult<{ deleted: boolean }>> {
  const result = await runAction({
    permission: "expenses.manage",
    schema: z.object({ id: idSchema }),
    input,
    run: async ({ id }, user) => ({ deleted: (await removeExpenseCategory(prisma, user, id)).deleted }),
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}
