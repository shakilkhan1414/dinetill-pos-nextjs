"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { runAction, type ActionResult } from "@/server/action";
import { createCustomer, deleteCustomer, getCustomer, updateCustomer, type CustomerCard, type CustomerDetail } from "@/server/customers/customers";
import { customerInput, type CustomerInput } from "@/server/customers/schemas";

const PERMISSION = "customers.manage" as const;
const idSchema = z.number().int().positive();

function done<T>(result: ActionResult<T>): ActionResult<T> {
  if (result.ok) revalidatePath("/admin/customers");
  return result;
}

export async function getCustomerAction(input: { id: number }): Promise<ActionResult<CustomerDetail>> {
  return runAction({ permission: PERMISSION, schema: z.object({ id: idSchema }), input, run: ({ id }, user) => getCustomer(prisma, user, id) });
}

export async function createCustomerAction(input: CustomerInput): Promise<ActionResult<CustomerCard>> {
  return done(await runAction({ permission: PERMISSION, schema: customerInput, input, run: (d, user) => createCustomer(prisma, user, d) }));
}

export async function updateCustomerAction(input: CustomerInput & { id: number }): Promise<ActionResult<CustomerCard>> {
  return done(
    await runAction({
      permission: PERMISSION,
      schema: customerInput.extend({ id: idSchema }),
      input,
      run: ({ id, ...d }, user) => updateCustomer(prisma, user, id, d),
    }),
  );
}

export async function deleteCustomerAction(input: { id: number }): Promise<ActionResult<void>> {
  return done(
    await runAction({
      permission: PERMISSION,
      schema: z.object({ id: idSchema }),
      input,
      run: ({ id }, user) => deleteCustomer(prisma, user, id),
    }),
  );
}
