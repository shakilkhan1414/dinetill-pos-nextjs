import { Suspense, type ReactNode } from "react";
import Box from "@mui/material/Box";
import Skeleton from "@mui/material/Skeleton";
import { ChefHat, ShoppingCart } from "lucide-react";
import AdminFrame, { SIDEBAR_WIDTH } from "@/components/admin/AdminFrame";
import LinkButton from "@/components/LinkButton";
import UserMenu from "@/components/UserMenu";
import { hasPermission } from "@/lib/rbac/guard";
import { requirePageUser } from "@/lib/rbac/page";
import { ui } from "@/theme/tokens";

/** Session-dependent chrome; streams in behind the layout's Suspense boundary. */
async function GuardedAdmin({ children }: { children: ReactNode }) {
  // Layouts do not guard sibling pages on client navigation, so every /admin/*
  // page and server action also checks its own permission; this alone is not enough.
  const user = await requirePageUser("dashboard.view", "/admin");
  return (
    <AdminFrame
      permissions={user.permissions}
      topbar={
        <>
          {hasPermission(user, "kitchen.view") ? (
            <LinkButton href="/kitchen" variant="outlined" startIcon={<ChefHat size={18} />}>
              Kitchen
            </LinkButton>
          ) : null}
          {hasPermission(user, "pos.sell") ? (
            <LinkButton href="/pos" variant="contained" startIcon={<ShoppingCart size={18} />}>
              Till
            </LinkButton>
          ) : null}
          <UserMenu name={user.name} role={user.role} />
        </>
      }
    >
      {children}
    </AdminFrame>
  );
}

function AdminSkeleton() {
  return (
    <Box sx={{ minHeight: "100dvh", display: "flex" }} aria-busy="true" aria-label="Loading">
      <Box sx={{ display: { xs: "none", lg: "block" }, width: SIDEBAR_WIDTH, bgcolor: ui.ink }} />
      <Box sx={{ flex: 1, px: { xs: 1.75, sm: 2.5, xl: 4 }, pt: 11 }}>
        <Skeleton variant="rounded" height={36} width={240} sx={{ mb: 3 }} />
        <Skeleton variant="rounded" height={280} />
      </Box>
    </Box>
  );
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<AdminSkeleton />}>
      <GuardedAdmin>{children}</GuardedAdmin>
    </Suspense>
  );
}
