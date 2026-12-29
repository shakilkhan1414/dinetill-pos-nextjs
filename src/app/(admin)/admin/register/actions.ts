"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { runAction, type ActionResult } from "@/server/action";
import {
  cashMovementInput,
  closeShiftInput,
  correctCountInput,
  createRegisterInput,
  renameRegisterInput,
  setRegisterActiveInput,
  type CashMovementInput,
  type CloseShiftInput,
  type CorrectCountInput,
} from "@/server/register/schemas";
import { closeShift, correctCount, createRegister, getSessionSummary, listMyShifts, type MyShift, renameRegister, setRegisterActive, type CloseShiftResult, type SessionSummary } from "@/server/register/sessions";
import { recordCashMovement, type CashMovementResult } from "@/server/register/transactions";

/**
 * Cash register actions, shared by the POS (close own shift, cash in/out)
 * and the admin register pages. The services re-check every permission
 * (owner vs `register.manage`).
 */

const PATH = "/admin/register";
const SELL_OR_MANAGE = ["pos.sell", "register.manage"] as const;

export async function closeShiftAction(input: CloseShiftInput): Promise<ActionResult<CloseShiftResult>> {
  const result = await runAction({
    permission: SELL_OR_MANAGE,
    schema: closeShiftInput,
    input,
    run: (data, user) => closeShift(prisma, user, data),
  });
  if (result.ok) {
    revalidatePath(PATH);
    revalidatePath(`${PATH}/${result.data.session.id}`);
  }
  return result;
}

/** The live expected cash, to pre-fill the counted cash at "End day". */
export async function expectedCashAction(input: { sessionId: number }): Promise<ActionResult<string | null>> {
  return runAction({
    permission: SELL_OR_MANAGE,
    schema: z.object({ sessionId: z.number().int().positive() }),
    input,
    run: async (data, user) => (await getSessionSummary(prisma, user, data.sessionId))?.expectedBalance ?? null,
  });
}

export async function correctCountAction(input: CorrectCountInput): Promise<ActionResult<SessionSummary>> {
  const result = await runAction({
    permission: "register.manage",
    schema: correctCountInput,
    input,
    run: (data, user) => correctCount(prisma, user, data),
  });
  if (result.ok) {
    revalidatePath(PATH);
    revalidatePath(`${PATH}/${result.data.id}`);
  }
  return result;
}

export async function recordCashMovementAction(input: CashMovementInput): Promise<ActionResult<CashMovementResult>> {
  const result = await runAction({
    permission: SELL_OR_MANAGE,
    schema: cashMovementInput,
    input,
    run: (data, user) => recordCashMovement(prisma, user, data),
  });
  if (result.ok) {
    revalidatePath(PATH);
    revalidatePath(`${PATH}/${result.data.sessionId}`);
  }
  return result;
}

/** The POS "My shifts" list: the signed-in user's own shifts, figures only once closed. */
export async function listMyShiftsAction(): Promise<ActionResult<{ rows: MyShift[]; total: number }>> {
  return runAction({
    permission: SELL_OR_MANAGE,
    schema: z.undefined(),
    input: undefined,
    run: (_input, user) => listMyShifts(prisma, user),
  });
}

type RegisterView = { id: number; name: string; isActive: boolean };

export async function createRegisterAction(input: z.input<typeof createRegisterInput>): Promise<ActionResult<RegisterView>> {
  const result = await runAction({
    permission: "register.manage",
    schema: createRegisterInput,
    input,
    run: (data, user) => createRegister(prisma, user, data),
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function renameRegisterAction(input: z.input<typeof renameRegisterInput>): Promise<ActionResult<RegisterView>> {
  const result = await runAction({
    permission: "register.manage",
    schema: renameRegisterInput,
    input,
    run: (data, user) => renameRegister(prisma, user, data),
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function setRegisterActiveAction(input: z.input<typeof setRegisterActiveInput>): Promise<ActionResult<RegisterView>> {
  const result = await runAction({
    permission: "register.manage",
    schema: setRegisterActiveInput,
    input,
    run: (data, user) => setRegisterActive(prisma, user, data),
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}
