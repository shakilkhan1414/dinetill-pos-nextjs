import type { Metadata } from "next";
import { Suspense } from "react";
import Box from "@mui/material/Box";
import Skeleton from "@mui/material/Skeleton";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { listPurchaseItemNames, listPurchases } from "@/server/purchases/purchases";
import { filterFromUrl, parsePurchasesUrl } from "@/server/purchases/schemas";
import PurchasesClient from "./PurchasesClient";

export const metadata: Metadata = { title: "Purchases · Momobucks POS" };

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

function PurchasesSkeleton() {
  return (
    <Box sx={{ maxWidth: 1360 }} aria-busy="true" aria-label="Loading purchases">
      <Skeleton variant="rounded" width={120} height={16} sx={{ mb: 1 }} />
      <Skeleton variant="rounded" width={220} height={40} sx={{ mb: 3 }} />
      {Array.from({ length: 8 }, (_, i) => (
        <Skeleton key={i} variant="rounded" height={56} sx={{ mb: 1, borderRadius: "14px" }} />
      ))}
    </Box>
  );
}

export default function PurchasesPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<PurchasesSkeleton />}>
      <Purchases searchParams={searchParams} />
    </Suspense>
  );
}
