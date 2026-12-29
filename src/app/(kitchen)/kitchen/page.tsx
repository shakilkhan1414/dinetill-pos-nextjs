import type { Metadata } from "next";
import { Suspense } from "react";
import Box from "@mui/material/Box";
import CircularProgress from "@mui/material/CircularProgress";
import UserMenu from "@/components/UserMenu";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/check";
import { requirePageUser } from "@/lib/rbac/page";
import { getKitchenBoard } from "@/server/kitchen/kitchen";
import KitchenDisplay from "./KitchenDisplay";

export const metadata: Metadata = { title: "Kitchen" };

async function Kitchen() {
  const user = await requirePageUser("kitchen.view", "/kitchen");
  const board = await getKitchenBoard(prisma, user);
  const exit = hasPermission(user, "dashboard.view") ? { href: "/admin", label: "Back office" } : hasPermission(user, "pos.sell") ? { href: "/pos", label: "Till" } : null;
  return <KitchenDisplay initialBoard={board} serverNow={new Date().toISOString()} exit={exit} userMenu={<UserMenu name={user.name} role={user.role} onDark />} />;
}

export default function KitchenPage() {
  return (
    <Suspense
      fallback={
        <Box role="status" aria-label="Loading the kitchen display" sx={{ height: "100dvh", display: "grid", placeItems: "center" }}>
          <CircularProgress />
        </Box>
      }
    >
      <Kitchen />
    </Suspense>
  );
}
