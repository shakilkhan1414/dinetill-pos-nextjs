import type { Metadata } from "next";
import { Suspense } from "react";
import PageSkeleton from "@/components/admin/PageSkeleton";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { listTables } from "@/server/tables/tables";
import TablesClient from "./TablesClient";

export const metadata: Metadata = { title: "Tables" };

async function Tables() {
  const user = await requirePageUser("tables.manage", "/admin/tables");
  return <TablesClient tables={await listTables(prisma, user)} />;
}

export default function TablesPage() {
  return (
    <Suspense fallback={<PageSkeleton label="tables" rows={3} rowHeight={150} />}>
      <Tables />
    </Suspense>
  );
}
