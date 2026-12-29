import type { Metadata } from "next";
import { Suspense } from "react";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/check";
import { requirePageUser } from "@/lib/rbac/page";
import { isAdmin, isSuperAdmin, listEmployees, passwordMinLength } from "@/server/employees/employees";
import { effectiveMinLength } from "@/server/employees/passwords";
import { EMPLOYEE_STATUSES } from "@/server/employees/schemas";
import { listAssignableRoles } from "@/server/employees/users";
import PageSkeleton from "@/components/admin/PageSkeleton";
import EmployeesClient from "./EmployeesClient";

export const metadata: Metadata = { title: "Employees" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function Employees({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser("employees.manage", "/admin/employees");
  const sp = await searchParams;
  const search = one(sp.q)?.trim().slice(0, 80) || undefined;
  const status = EMPLOYEE_STATUSES.find((s) => s === one(sp.status)) ?? "all";
  const roleNum = Number(one(sp.role));
  const roleId = Number.isInteger(roleNum) && roleNum > 0 ? roleNum : undefined;
  const [rows, assignable, allRoles, minLen] = await Promise.all([
    listEmployees(prisma, user, { search, status, roleId }),
    listAssignableRoles(prisma, user),
    prisma.role.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    passwordMinLength(prisma, user.branchId),
  ]);
  return (
    <EmployeesClient
      rows={rows}
      filter={{ search: search ?? "", status, roleId: roleId ? String(roleId) : "" }}
      assignableRoles={assignable}
      allRoles={allRoles}
      me={{
        userId: user.id,
        canSeeSalary: hasPermission(user, "reports.financial"),
        isAdmin: isAdmin(user),
        isSuperAdmin: isSuperAdmin(user),
      }}
      passwordMinLength={effectiveMinLength(minLen)}
    />
  );
}

export default function EmployeesPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<PageSkeleton label="employees" filters rowHeight={64} />}>
      <Employees searchParams={searchParams} />
    </Suspense>
  );
}
