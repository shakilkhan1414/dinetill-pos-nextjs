import type { Metadata } from "next";
import { Suspense } from "react";
import Skeleton from "@mui/material/Skeleton";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { listCampaigns } from "@/server/campaigns/campaigns";
import CampaignsClient from "./CampaignsClient";

export const metadata: Metadata = { title: "Campaigns · Momobucks POS" };

async function Campaigns() {
  const user = await requirePageUser("campaigns.manage", "/admin/campaigns");
  const [rows, products] = await Promise.all([
    listCampaigns(prisma, user.branchId),
    prisma.product.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  return <CampaignsClient rows={rows} products={products} now={new Date().toISOString()} />;
}

export default function CampaignsPage() {
  return (
    <Suspense fallback={<Skeleton variant="rounded" height={240} aria-label="Loading campaigns" />}>
      <Campaigns />
    </Suspense>
  );
}
