import type { Metadata } from "next";
import { Suspense } from "react";
import Box from "@mui/material/Box";
import { MomoGlyph } from "@/components/brand/Logo";
import PosApp, { type PosSettings } from "@/components/pos/PosApp";
import UserMenu from "@/components/UserMenu";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/guard";
import { requirePageUser } from "@/lib/rbac/page";
import { posCampaigns } from "@/server/campaigns/campaigns";
import { getSellableMenu } from "@/server/pos/menu";
import { discountLimitFor, listOpenOrders, loadSettings, pricingSettingsOf } from "@/server/pos/orders";
import { getOpenShift, listRegisters } from "@/server/pos/shifts";
import { brand } from "@/theme/theme";

export const metadata: Metadata = { title: "POS · Momobucks" };

async function PosScreen() {
  const user = await requirePageUser("pos.sell", "/pos");
  const [menu, shift, registers, shop, openOrders, campaigns] = await Promise.all([
    getSellableMenu(prisma),
    getOpenShift(prisma, user),
    listRegisters(prisma, user.branchId),
    loadSettings(prisma, user.branchId),
    listOpenOrders(prisma, user),
    posCampaigns(prisma, user.branchId, new Date()),
  ]);
  const settings: PosSettings = {
    pricing: pricingSettingsOf(shop),
    requireRegisterSession: shop.requireRegisterSession,
    receipt: {
      shopName: shop.shopName,
      tagline: shop.tagline,
      receiptHeader: shop.receiptHeader,
      receiptFooter: shop.receiptFooter,
      address: shop.address,
      phone: shop.phone,
      businessInfo: shop.businessInfo,
      taxInclusive: shop.taxInclusive,
      currencySymbol: shop.currencySymbol,
      printCurrencyLabel: shop.printCurrencyLabel,
    },
  };
  const limit = await discountLimitFor(prisma, user.id);
  return (
    <PosApp
      user={{
        id: user.id,
        canDiscount: hasPermission(user, "pos.discount"),
        canModify: hasPermission(user, "orders.modify"),
        canCancel: hasPermission(user, "orders.cancel"),
        canAdmin: hasPermission(user, "dashboard.view"),
        canViewSales: hasPermission(user, "orders.view_own"),
        canManageRegister: hasPermission(user, "register.manage"),
        maxDiscountPercent: limit.toFixed(2),
      }}
      userMenu={<UserMenu name={user.name} role={user.role} tone="light" />}
      menu={menu}
      settings={settings}
      initialShift={shift}
      registers={registers}
      initialOpenOrders={openOrders}
      initialCampaigns={campaigns}
      serverNow={new Date().toISOString()}
    />
  );
}

function PosLoading() {
  return (
    <Box
      aria-busy="true"
      aria-label="Loading the till"
      sx={{ height: "100dvh", display: "grid", placeItems: "center", bgcolor: "background.default" }}
    >
      <Box
        sx={{
          animation: "mbPulse 1.1s ease-in-out infinite",
          "@keyframes mbPulse": {
            "0%,100%": { opacity: 0.45, transform: "scale(0.96)" },
            "50%": { opacity: 1, transform: "scale(1)" },
          },
          filter: `drop-shadow(0 10px 24px ${brand.red}33)`,
        }}
      >
        <MomoGlyph size={64} />
      </Box>
    </Box>
  );
}

export default function PosPage() {
  return (
    <Suspense fallback={<PosLoading />}>
      <PosScreen />
    </Suspense>
  );
}
