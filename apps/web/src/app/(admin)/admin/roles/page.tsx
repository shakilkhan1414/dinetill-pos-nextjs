import type { Metadata } from "next";
import { Suspense } from "react";
import Box from "@mui/material/Box";
import Skeleton from "@mui/material/Skeleton";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { listRoles } from "@/server/roles/roles";
import RolesClient from "./RolesClient";

export const metadata: Metadata = { title: "Roles · Momobucks POS" };

async function Roles() {
  const user = await requirePageUser("roles.manage", "/admin/roles");
  const roles = await listRoles(prisma, user);
  // P8-R5: only a Super Admin may grant keys it does not hold, and roles.manage at all (enforced in the service).
  const grantable = user.role === "SUPER_ADMIN" ? null : user.permissions.filter((k) => k !== "roles.manage");
  return <RolesClient roles={roles} grantable={grantable} />;
}

function RolesSkeleton() {
  return (
    <Box sx={{ maxWidth: 1180 }} aria-busy="true" aria-label="Loading roles">
      <Skeleton variant="rounded" width={120} height={16} sx={{ mb: 1 }} />
      <Skeleton variant="rounded" width={260} height={40} sx={{ mb: 3 }} />
      {Array.from({ length: 4 }, (_, i) => (
        <Skeleton key={i} variant="rounded" height={88} sx={{ mb: 1.5, borderRadius: "14px" }} />
      ))}
    </Box>
  );
}

export default function RolesPage() {
  return (
    <Suspense fallback={<RolesSkeleton />}>
      <Roles />
    </Suspense>
  );
}
