import type { Metadata } from "next";
import { Suspense } from "react";
import PageSkeleton from "@/components/admin/PageSkeleton";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { listStock } from "@/server/stock/stock";
import StockClient from "./StockClient";

export const metadata: Metadata = { title: "Stock" };

async function Stock() {
  const user = await requirePageUser("stock.manage", "/admin/stock");
  return <StockClient rows={await listStock(prisma, user)} />;
}

export default function StockPage() {
  return (
    <Suspense fallback={<PageSkeleton label="stock" tiles={3} filters />}>
      <Stock />
    </Suspense>
  );
}
