import type { Metadata } from "next";
import { Suspense } from "react";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/check";
import { requirePageUser } from "@/lib/rbac/page";
import { listExpenseCategories } from "@/server/expenses/categories";
import { expenseSummary, listExpenses, toDhakaYmd } from "@/server/expenses/expenses";
import { filterFromUrl, parseExpensesUrl } from "@/server/expenses/schemas";
import { getOpenShift } from "@/server/pos/shifts";
import PageSkeleton from "@/components/admin/PageSkeleton";
import ExpensesClient from "./ExpensesClient";

export const metadata: Metadata = { title: "Expenses" };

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

export default function ExpensesPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<PageSkeleton label="expenses" tiles={2} filters />}>
      <Expenses searchParams={searchParams} />
    </Suspense>
  );
}
