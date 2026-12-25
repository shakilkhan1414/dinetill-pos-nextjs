import type { Metadata } from "next";
import { Suspense } from "react";
import Box from "@mui/material/Box";
import Skeleton from "@mui/material/Skeleton";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { loadSettings, pricingSettingsOf } from "@/server/pos/orders";
import { getPrintSettings, listPrinters } from "@/server/printing/printers";
import PrintersClient, { type ShopInfo } from "./PrintersClient";

export const metadata: Metadata = { title: "Printers · Momobucks POS" };

async function Printers() {
  const user = await requirePageUser("printers.manage", "/admin/printers");
  const [printers, settings, s] = await Promise.all([
    listPrinters(prisma, user),
    getPrintSettings(prisma, user),
    loadSettings(prisma, user.branchId),
  ]);
  const shop: ShopInfo = {
    name: s.shopName,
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

function PrintersSkeleton() {
  return (
    <Box sx={{ maxWidth: 1080 }} aria-busy="true" aria-label="Loading printers">
      <Skeleton variant="rounded" width={120} height={16} sx={{ mb: 1 }} />
      <Skeleton variant="rounded" width={260} height={40} sx={{ mb: 4 }} />
      <Skeleton variant="rounded" height={180} sx={{ mb: 3, borderRadius: "14px" }} />
      {Array.from({ length: 3 }, (_, i) => (
        <Skeleton key={i} variant="rounded" height={56} sx={{ mb: 1, borderRadius: "14px" }} />
      ))}
    </Box>
  );
}

export default function PrintersPage() {
  return (
    <Suspense fallback={<PrintersSkeleton />}>
      <Printers />
    </Suspense>
  );
}
