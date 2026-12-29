import type { Metadata } from "next";
import { Suspense } from "react";
import PageSkeleton from "@/components/admin/PageSkeleton";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { listModifierGroups } from "@/server/catalog/modifiers";
import AddonsClient from "./AddonsClient";

export const metadata: Metadata = { title: "Add-ons" };

async function Addons() {
  const user = await requirePageUser("products.manage", "/admin/addons");
  return <AddonsClient groups={await listModifierGroups(prisma, user)} />;
}

export default function AddonsPage() {
  return (
    <Suspense fallback={<PageSkeleton label="add-ons" rows={4} rowHeight={150} />}>
      <Addons />
    </Suspense>
  );
}
