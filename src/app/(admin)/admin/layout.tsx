import { Suspense, type ReactNode } from "react";
import Box from "@mui/material/Box";
import Skeleton from "@mui/material/Skeleton";
import AdminFrame from "@/components/admin/AdminFrame";
import Sidebar from "@/components/admin/Sidebar";
import UserMenu from "@/components/UserMenu";
import { requirePageUser } from "@/lib/rbac/page";

/** Session-dependent chrome; streams in behind the layout's Suspense boundary. */
async function GuardedAdmin({ children }: { children: ReactNode }) {
  // Server-side guard (the proxy is only a fast path).
  // NOTE: layouts do not guard sibling pages on client navigation, so every
  // /admin/* page and server action must call requirePageUser / requirePermission
  // itself; this layout check alone is not sufficient.
  const user = await requirePageUser("dashboard.view", "/admin");
  return (
    <AdminFrame sidebar={<Sidebar permissions={user.permissions} />} topbar={<UserMenu name={user.name} role={user.role} />}>
      {children}
    </AdminFrame>
  );
}

function AdminSkeleton() {
  return (
    <Box sx={{ minHeight: "100dvh", display: "flex" }} aria-busy="true" aria-label="Loading">
      <Box sx={{ display: { xs: "none", md: "block" }, width: 264, bgcolor: "#2B2523" }} />
      <Box sx={{ flex: 1, px: { xs: 2, md: 5 }, pt: 2 }}>
        <Skeleton variant="rounded" height={36} width={240} sx={{ mb: 3 }} />
        <Skeleton variant="rounded" height={280} sx={{ borderRadius: "14px" }} />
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
