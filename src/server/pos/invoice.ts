import { dhakaYmd } from "@/lib/dates";
import { DomainError } from "@/server/errors";
import type { Tx } from "./db";

/**
 * Allocates the next invoice number for the branch's Dhaka business day:
 * `${invoicePrefix}-${YYYYMMDD}-${seq padded to invoicePadding}`.
 * Must run inside the order transaction: the atomic insert-or-increment holds
 * the sequence row lock until commit, so concurrent orders never share a
 * number and a rolled-back order does not consume one.
 */
export async function nextInvoiceNo(tx: Tx, branchId: number, now: Date): Promise<string> {
  const settings = await tx.shopSettings.findUnique({
    where: { branchId },
    select: { invoicePrefix: true, invoicePadding: true },
  });
  if (!settings) throw new DomainError("Shop settings are missing for this branch");
  const date = dhakaYmd(now);
  // Single statement: race-free even for the first order of the day (a Prisma
  // upsert can hit a unique violation when two transactions create the row).
  await tx.$executeRaw`
    INSERT INTO \`InvoiceSequence\` (branchId, date, lastNumber, createdAt, updatedAt)
    VALUES (${branchId}, ${date}, 1, NOW(3), NOW(3))
    ON DUPLICATE KEY UPDATE lastNumber = lastNumber + 1, updatedAt = NOW(3)`;
  const seq = await tx.invoiceSequence.findUniqueOrThrow({
    where: { branchId_date: { branchId, date } },
    select: { lastNumber: true },
  });
  return `${settings.invoicePrefix}-${date}-${String(seq.lastNumber).padStart(settings.invoicePadding, "0")}`;
}
