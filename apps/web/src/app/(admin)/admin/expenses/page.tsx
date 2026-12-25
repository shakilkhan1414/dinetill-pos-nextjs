import type { Metadata } from "next";
import { Suspense } from "react";
import Box from "@mui/material/Box";
import Skeleton from "@mui/material/Skeleton";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/check";
import { requirePageUser } from "@/lib/rbac/page";
import { listExpenseCategories } from "@/server/expenses/categories";
import { expenseSummary, listExpenses, toDhakaYmd } from "@/server/expenses/expenses";
import { filterFromUrl, parseExpensesUrl } from "@/server/expenses/schemas";
import { getOpenShift } from "@/server/pos/shifts";
import ExpensesClient from "./ExpensesClient";

export const metadata: Metadata = { title: "Expenses · Momobucks POS" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function Expenses({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser("expenses.manage", "/admin/expenses");
  const url = parseExpensesUrl(await searchParams);
  const query = (page: number) => listExpenses(prisma, user, filterFromUrl({ ...url, page }));
  const [first, summary, categories, shift] = await Promise.all([
    query(url.page),
    expenseSummary(prisma, user, filterFromUrl(url), url.summary),
    listExpenseCategories(prisma, user, { includeInactive: true }),
    getOpenShift(prisma, user),
  ]);
  // A page past the end (stale link) shows the last page instead of "nothing".
  const lastPage = Math.max(1, Math.ceil(first.total / url.pageSize));
  const page = Math.min(url.page, lastPage);
  const list = page === url.page ? first : await query(page);

  return (
    <ExpensesClient
      list={list}
      summary={summary}
      state={{ ...url, page }}
      categories={categories}
      openShift={shift ? { id: shift.id, registerName: shift.registerName } : null}
      canDelete={hasPermission(user, "expenses.delete")}
      today={toDhakaYmd(new Date())}
    />
  );
}

function ExpensesSkeleton() {
  return (
    <Box sx={{ maxWidth: 1360 }} aria-busy="true" aria-label="Loading expenses">
      <Skeleton variant="rounded" width={120} height={16} sx={{ mb: 1 }} />
      <Skeleton variant="rounded" width={220} height={40} sx={{ mb: 3 }} />
      <Skeleton variant="rounded" height={56} sx={{ mb: 2, maxWidth: 900, borderRadius: "14px" }} />
      <Skeleton variant="rounded" height={88} sx={{ mb: 2, borderRadius: "14px" }} />
      {Array.from({ length: 8 }, (_, i) => (
        <Skeleton key={i} variant="rounded" height={56} sx={{ mb: 1, borderRadius: "14px" }} />
      ))}
    </Box>
  );
}

export default function ExpensesPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<ExpensesSkeleton />}>
      <Expenses searchParams={searchParams} />
    </Suspense>
  );
}
