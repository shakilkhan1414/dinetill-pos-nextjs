import type { Metadata } from "next";
import { Suspense } from "react";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { listPurchaseItemNames, listPurchases } from "@/server/purchases/purchases";
import { filterFromUrl, parsePurchasesUrl } from "@/server/purchases/schemas";
import PageSkeleton from "@/components/admin/PageSkeleton";
import PurchasesClient from "./PurchasesClient";

export const metadata: Metadata = { title: "Purchases" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function Purchases({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser("purchases.manage", "/admin/purchases");
  const url = parsePurchasesUrl(await searchParams);
  const query = (page: number) => listPurchases(prisma, user, filterFromUrl({ ...url, page }));
  const [first, suggestions] = await Promise.all([query(url.page), listPurchaseItemNames(prisma, user)]);
  // A page past the end (stale link) shows the last page instead of "nothing".
  const lastPage = Math.max(1, Math.ceil(first.total / url.pageSize));
  const page = Math.min(url.page, lastPage);
  const list = page === url.page ? first : await query(page);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Dhaka" });
  return <PurchasesClient list={list} state={{ ...url, page }} suggestions={suggestions} today={today} />;
}

export default function PurchasesPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<PageSkeleton label="purchases" tiles={2} filters />}>
      <Purchases searchParams={searchParams} />
    </Suspense>
  );
}
