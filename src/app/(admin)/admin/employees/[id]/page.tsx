import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import PageHeader from "@/components/admin/PageHeader";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { getEmployee, type EmployeeRow } from "@/server/employees/employees";
import { DomainError } from "@/server/errors";
import { roleLabel } from "@/server/employees/schemas";
import PageSkeleton from "@/components/admin/PageSkeleton";
import Badge from "@/components/ui/Badge";
import Panel from "@/components/ui/Panel";
import { ui } from "@/theme/tokens";
import { StatusChips } from "../EmployeesClient";

export const metadata: Metadata = { title: "Employee" };

type Params = Promise<{ id: string }>;

const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" });
const when = (iso: string | null) => (iso ? fmt.format(new Date(iso)) : "—");

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <Box>
      <Typography sx={{ fontSize: 13.5, color: ui.muted }}>
        {label}
      </Typography>
      <Typography sx={{ fontWeight: 500 }}>{value ?? "—"}</Typography>
    </Box>
  );
}

const GRID = { display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr 1fr", md: "repeat(4, 1fr)" } } as const;

function Details({ e }: { e: EmployeeRow }) {
  return (
    <Panel title="Details">
      <Box sx={GRID}>
        <Field label="Designation" value={e.designation} />
        <Field label="Phone" value={e.phone} />
        <Field label="Join date" value={e.joinDate} />
        <Field label="NID" value={e.nid} />
        {e.salary !== null ? <Field label="Salary" value={`৳${Number(e.salary).toLocaleString("en-US")}`} /> : null}
        <Field label="Max discount" value={`${e.maxDiscountPercent.replace(/\.00$/, "")}%`} />
        <Box sx={{ gridColumn: { xs: "1 / -1", md: "span 2" } }}>
          <Field label="Address" value={e.address} />
        </Box>
      </Box>
    </Panel>
  );
}

function Account({ e }: { e: EmployeeRow }) {
  const a = e.account;
  return (
    <Panel title="Login">
      <Box sx={GRID}>
        {a ? (
          <>
            <Field label="Username" value={a.username} />
            <Field label="Role" value={<Badge tone="primary">{roleLabel(a.roleName)}</Badge>} />
            <Field label="Last login" value={when(a.lastLoginAt)} />
            <Field label="Login" value={a.isActive ? (a.locked ? "Locked (too many attempts)" : "Enabled") : "Disabled"} />
          </>
        ) : (
          <Typography sx={{ color: "text.secondary", gridColumn: "1 / -1" }}>No login: this person cannot use the till or the back office.</Typography>
        )}
      </Box>
    </Panel>
  );
}

async function Profile({ params }: { params: Params }) {
  const { id: raw } = await params;
  const user = await requirePageUser("employees.manage", `/admin/employees/${encodeURIComponent(raw)}`);
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) notFound();
  let e: EmployeeRow;
  try {
    e = await getEmployee(prisma, user, id);
  } catch (err) {
    if (err instanceof DomainError) notFound();
    throw err;
  }

  return (
    <Box sx={{ display: "grid", gap: 2 }}>
      <PageHeader title={e.name} back={{ href: "/admin/employees", label: "Employees" }} actions={<StatusChips e={e} />} />
      <Details e={e} />
      <Account e={e} />
    </Box>
  );
}

export default function EmployeeProfilePage({ params }: { params: Params }) {
  return (
    <Suspense fallback={<PageSkeleton label="employee" rows={2} rowHeight={140} />}>
      <Profile params={params} />
    </Suspense>
  );
}
