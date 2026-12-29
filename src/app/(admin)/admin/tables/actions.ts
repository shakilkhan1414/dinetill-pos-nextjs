"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { runAction, type ActionResult } from "@/server/action";
import { tableBatchInput, tableInput, type TableBatchInput, type TableInput } from "@/server/tables/schemas";
import { createTable, createTables, deleteTable, updateTable } from "@/server/tables/tables";

const PERMISSION = "tables.manage" as const;
const idSchema = z.number().int().positive();

function done(result: ActionResult<void>): ActionResult<void> {
  if (result.ok) revalidatePath("/admin/tables");
  return result;
}

export async function createTableAction(input: TableInput): Promise<ActionResult<void>> {
  return done(await runAction({ permission: PERMISSION, schema: tableInput, input, run: (d, user) => createTable(prisma, user, d) }));
}

export async function createTablesAction(input: TableBatchInput): Promise<ActionResult<void>> {
  return done(await runAction({ permission: PERMISSION, schema: tableBatchInput, input, run: (d, user) => createTables(prisma, user, d) }));
}

export async function updateTableAction(input: TableInput & { id: number }): Promise<ActionResult<void>> {
  return done(
    await runAction({
      permission: PERMISSION,
      schema: tableInput.extend({ id: idSchema }),
      input,
      run: ({ id, ...d }, user) => updateTable(prisma, user, id, d),
    }),
  );
}

export async function deleteTableAction(input: { id: number }): Promise<ActionResult<void>> {
  return done(
    await runAction({ permission: PERMISSION, schema: z.object({ id: idSchema }), input, run: ({ id }, user) => deleteTable(prisma, user, id) }),
  );
}
