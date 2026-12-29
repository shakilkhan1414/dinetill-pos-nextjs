import type { Metadata } from "next";
import { Suspense } from "react";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { loadSettings, pricingSettingsOf } from "@/server/pos/orders";
import { getPrintSettings, listPrinters } from "@/server/printing/printers";
import PageSkeleton from "@/components/admin/PageSkeleton";
import PrintersClient, { type ShopInfo } from "./PrintersClient";

export const metadata: Metadata = { title: "Printers" };

async function Printers() {
  const user = await requirePageUser("printers.manage", "/admin/printers");
  const [printers, settings, s] = await Promise.all([
    listPrinters(prisma, user),
    getPrintSettings(prisma, user),
    loadSettings(prisma, user.branchId),
  ]);
  const shop: ShopInfo = {
    name: s.shopName,
    logoUrl: s.logo,
    tagline: s.tagline,
    address: s.address,
    phone: s.phone,
    header: s.receiptHeader,
    footer: s.receiptFooter,
    businessInfo: s.businessInfo,
    currencySymbol: s.currencySymbol,
    ...pricingSettingsOf(s),
  };
  return <PrintersClient printers={printers} settings={settings} shop={shop} />;
}

export default function PrintersPage() {
  return (
    <Suspense fallback={<PageSkeleton label="printers" rows={4} />}>
      <Printers />
    </Suspense>
  );
}
