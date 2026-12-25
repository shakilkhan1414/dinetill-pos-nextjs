import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Paper from "@mui/material/Paper";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import { ArrowLeft } from "lucide-react";
import PageHeader from "@/components/admin/PageHeader";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { getEmployee, type EmployeeRow } from "@/server/employees/employees";
import { DomainError } from "@/server/errors";
import { roleLabel } from "@/server/employees/schemas";
import { StatusChips } from "../EmployeesClient";

export const metadata: Metadata = { title: "Employee · Momobucks POS" };

type Params = Promise<{ id: string }>;

const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" });
const when = (iso: string | null) => (iso ? fmt.format(new Date(iso)) : "—");

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <Box>
      <Typography variant="caption" sx={{ color: "text.secondary", textTransform: "uppercase", letterSpacing: 0.6 }}>
        {label}
      </Typography>
      <Typography sx={{ fontWeight: 500 }}>{value ?? "—"}</Typography>
    </Box>
  );
}

function Details({ e }: { e: EmployeeRow }) {
  return (
    <Paper variant="outlined" sx={{ p: 2.5, borderRadius: "14px", display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr 1fr", md: "repeat(4, 1fr)" } }}>
      <Field label="Designation" value={e.designation} />
      <Field label="Phone" value={e.phone} />
      <Field label="Join date" value={e.joinDate} />
      <Field label="NID" value={e.nid} />
      {e.salary !== null ? <Field label="Salary" value={`৳${Number(e.salary).toLocaleString("en-US")}`} /> : null}
      <Field label="Max discount" value={`${e.maxDiscountPercent.replace(/\.00$/, "")}%`} />
      <Box sx={{ gridColumn: { xs: "1 / -1", md: "span 2" } }}>
        <Field label="Address" value={e.address} />
      </Box>
    </Paper>
  );
}

function Account({ e }: { e: EmployeeRow }) {
  const a = e.account;
  return (
    <Paper variant="outlined" sx={{ p: 2.5, borderRadius: "14px", display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr 1fr", md: "repeat(4, 1fr)" } }}>
      {a ? (
        <>
          <Field label="Username" value={<Box component="span" sx={{ fontFamily: "monospace" }}>{a.username}</Box>} />
          <Field label="Role" value={<Chip size="small" label={roleLabel(a.roleName)} />} />
          <Field label="Last login" value={when(a.lastLoginAt)} />
          <Field label="Login" value={a.isActive ? (a.locked ? "Locked (too many attempts)" : "Enabled") : "Disabled"} />
        </>
      ) : (
        <Typography sx={{ color: "text.secondary", gridColumn: "1 / -1" }}>No login — this employee cannot use the POS or admin.</Typography>
      )}
    </Paper>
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
    <Box sx={{ maxWidth: 1180, display: "grid", gap: 2.5 }}>
      <Box>
        <Button href="/admin/employees" size="small" startIcon={<ArrowLeft size={16} />} color="inherit">
          Employees
        </Button>
      </Box>
      <PageHeader overline="Employee" title={e.name} description={<StatusChips e={e} />} />
      <Details e={e} />
      <Typography variant="h6" component="h2" sx={{ fontWeight: 700 }}>
        Login
      </Typography>
      <Account e={e} />
    </Box>
  );
}

function ProfileSkeleton() {
  return (
    <Box sx={{ maxWidth: 1180 }} aria-busy="true" aria-label="Loading employee">
      <Skeleton variant="rounded" width={120} height={16} sx={{ mb: 1 }} />
      <Skeleton variant="rounded" width={260} height={40} sx={{ mb: 3 }} />
      <Skeleton variant="rounded" height={120} sx={{ mb: 2, borderRadius: "14px" }} />
      <Skeleton variant="rounded" height={80} sx={{ borderRadius: "14px" }} />
    </Box>
  );
}

export default function EmployeeProfilePage({ params }: { params: Params }) {
  return (
    <Suspense fallback={<ProfileSkeleton />}>
      <Profile params={params} />
    </Suspense>
  );
}
