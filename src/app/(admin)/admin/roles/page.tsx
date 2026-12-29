import type { Metadata } from "next";
import { Suspense } from "react";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { listRoles } from "@/server/roles/roles";
import PageSkeleton from "@/components/admin/PageSkeleton";
import RolesClient from "./RolesClient";

export const metadata: Metadata = { title: "Roles" };

async function Roles() {
  const user = await requirePageUser("roles.manage", "/admin/roles");
  const roles = await listRoles(prisma, user);
  // P8-R5: only a Super Admin may grant keys it does not hold, and roles.manage at all (enforced in the service).
  const grantable = user.role === "SUPER_ADMIN" ? null : user.permissions.filter((k) => k !== "roles.manage");
  return <RolesClient roles={roles} grantable={grantable} />;
}

export default function RolesPage() {
  return (
    <Suspense fallback={<PageSkeleton label="roles" rows={5} rowHeight={84} />}>
      <Roles />
    </Suspense>
  );
}
