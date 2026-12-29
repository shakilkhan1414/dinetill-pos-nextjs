"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ListItemIcon from "@mui/material/ListItemIcon";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { KeyRound, LineChart, MoreVertical, Pencil, Plus, Power, ShieldCheck, Trash2, UserPlus, Users } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import DataTable from "@/components/admin/DataTable";
import PageHeader from "@/components/admin/PageHeader";
import { FLOOR_ROLES } from "@/lib/rbac/permissions";
import type { ActionResult } from "@/server/action";
import type { EmployeeRow } from "@/server/employees/employees";
import { roleLabel, type EmployeeStatus } from "@/server/employees/schemas";
import type { RoleOption } from "@/server/employees/users";
import { ui } from "@/theme/tokens";
import FilterBar from "@/components/admin/FilterBar";
import IconAction from "@/components/admin/IconAction";
import Badge from "@/components/ui/Badge";
import EmptyState from "@/components/ui/EmptyState";
import SearchField from "@/components/ui/SearchField";
import { useToast } from "@/components/ui/Toast";
import { callAction } from "@/lib/call-action";
import { RoleDialog } from "./AccountDialogs";
import EmployeeForm, { AddLoginDialog } from "./EmployeeForm";
import ResetPasswordDialog from "./ResetPasswordDialog";
import { deleteEmployeeAction, setEmployeeActiveAction } from "./actions";

type Filter = { search: string; status: EmployeeStatus; roleId: string };
type Me = { userId: number; canSeeSalary: boolean; isAdmin: boolean; isSuperAdmin: boolean };
type DialogOpen = { kind: "form"; editing: EmployeeRow | null } | { kind: "login" | "password" | "role"; employee: EmployeeRow };
type DialogState = DialogOpen & { key: number };

const STATUS_LABEL: Record<EmployeeStatus, string> = { all: "All", active: "Active", inactive: "Inactive" };
const money = (s: string) => `৳${Number(s).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const pct = (s: string) => `${s.replace(/\.00$/, "")}%`;

/** Mirrors the server rule: non-admins manage employees without a login or with a CASHIER login; SUPER_ADMIN accounts only a SUPER_ADMIN (P8-R6). */
const canManage = (me: Me, e: EmployeeRow) =>
  e.account?.roleName === "SUPER_ADMIN" ? me.isSuperAdmin : me.isAdmin || !e.account || FLOOR_ROLES.includes(e.account.roleName);
const isMe = (me: Me, e: EmployeeRow) => e.account?.userId === me.userId;

export function StatusChips({ e }: { e: EmployeeRow }) {
  return (
    <Box sx={{ display: "inline-flex", flexWrap: "wrap", gap: 0.5 }}>
      {e.isActive ? <Badge tone="good">Active</Badge> : <Badge>Inactive</Badge>}
      {e.account?.locked ? <Badge tone="warn">Locked</Badge> : null}
    </Box>
  );
}

export default function EmployeesClient({
  rows,
  filter,
  assignableRoles,
  allRoles,
  me,
  passwordMinLength,
}: {
  rows: EmployeeRow[];
  filter: Filter;
  assignableRoles: RoleOption[];
  allRoles: RoleOption[];
  me: Me;
  passwordMinLength: number;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [navigating, startNav] = useTransition();
  const [busy, startBusy] = useTransition();
  const [search, setSearch] = useState(filter.search);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [menu, setMenu] = useState<{ anchor: HTMLElement; employee: EmployeeRow } | null>(null);
  const [confirm, setConfirm] = useState<{ kind: "delete" | "deactivate"; employee: EmployeeRow } | null>(null);
  const toast = useToast();

  const go = (next: Partial<Filter>) => {
    const f = { ...filter, search, ...next };
    const params = new URLSearchParams();
    if (f.search.trim()) params.set("q", f.search.trim());
    if (f.status !== "all") params.set("status", f.status);
    if (f.roleId) params.set("role", f.roleId);
    const qs = params.toString();
    startNav(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };
  useEffect(() => {
    if (search === filter.search) return;
    const t = setTimeout(() => go({ search }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `go` closes over the latest filter
  }, [search]);

  const run = <T,>(action: () => Promise<ActionResult<T>>, success: string, after?: () => void) =>
    startBusy(async () => {
      const result = await callAction(action);
      toast(result.ok ? { severity: "success", message: success } : { severity: "error", message: result.error });
      after?.();
    });

  const open = (d: DialogOpen) => setDialog((prev) => ({ ...d, key: (prev?.key ?? 0) + 1 }));
  const closeWith = (message: string) => {
    setDialog(null);
    toast({ severity: "success", message });
  };
  const filtered = !!(filter.search || filter.status !== "all" || filter.roleId);

  const columns = useMemo<ColumnDef<EmployeeRow>[]>(() => {
    const cols: ColumnDef<EmployeeRow>[] = [
      {
        accessorKey: "name",
        header: "Employee",
        cell: ({ row }) => {
          const e = row.original;
          return (
            <Box>
              <Typography
                component={Link}
                href={`/admin/employees/${e.id}`}
                sx={{ fontWeight: 700, color: "text.primary", textDecoration: "none", "&:hover": { textDecoration: "underline" } }}
              >
                {e.name}
                {isMe(me, e) ? " (you)" : ""}
              </Typography>
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                {[e.designation, e.phone].filter(Boolean).join(" · ") || "—"}
              </Typography>
            </Box>
          );
        },
      },
      {
        id: "login",
        header: "Login",
        cell: ({ row }) => {
          const a = row.original.account;
          return a ? (
            <Box sx={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 1 }}>
              {a.username}
              <Badge tone={a.roleName === "SUPER_ADMIN" ? "primary" : "neutral"}>{roleLabel(a.roleName)}</Badge>
            </Box>
          ) : (
            <Box sx={{ color: ui.muted }}>No login</Box>
          );
        },
      },
    ];
    if (me.canSeeSalary) {
      cols.push({
        accessorKey: "salary",
        header: "Salary",
        meta: { align: "right", hideOnMobile: true },
        cell: ({ row }) => <Typography sx={{ fontVariantNumeric: "tabular-nums" }}>{row.original.salary ? money(row.original.salary) : "—"}</Typography>,
      });
    }
    cols.push(
      {
        accessorKey: "maxDiscountPercent",
        header: "Max discount",
        meta: { align: "right", hideOnMobile: true },
        cell: ({ row }) => <Typography sx={{ fontVariantNumeric: "tabular-nums" }}>{pct(row.original.maxDiscountPercent)}</Typography>,
      },
      { id: "status", header: "Status", cell: ({ row }) => <StatusChips e={row.original} /> },
      {
        id: "actions",
        header: "",
        meta: { align: "right", width: 140 },
        cell: ({ row }) => {
          const e = row.original;
          if (!canManage(me, e)) {
            return (
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                Super admin only
              </Typography>
            );
          }
          return (
            <Box sx={{ display: "inline-flex", gap: 0.5 }}>
              <IconAction title="Edit" label={`Edit ${e.name}`} disabled={busy} onClick={() => open({ kind: "form", editing: e })} icon={<Pencil size={17} />} />
              {e.account ? <IconAction title="Reset password" label={`Reset password for ${e.name}`} disabled={busy} onClick={() => open({ kind: "password", employee: e })} icon={<KeyRound size={17} />} /> : null}
              <IconAction title="More" label={`More actions for ${e.name}`} disabled={busy} onClick={(ev) => setMenu({ anchor: ev.currentTarget, employee: e })} icon={<MoreVertical size={17} />} />
            </Box>
          );
        },
      },
    );
    return cols;
  }, [busy, me]);

  const m = menu?.employee;
  const closeMenu = () => setMenu(null);

  return (
    <>
      <PageHeader
        title="Employees"
        description="Your team and their logins. Switching someone off signs them out within a minute."
        actions={
          <>
            <Button component={Link} href="/admin/employees/performance" variant="outlined" startIcon={<LineChart size={18} />}>
              Performance
            </Button>
            <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => open({ kind: "form", editing: null })}>
              Add employee
            </Button>
          </>
        }
      />

      <FilterBar label="employees" loading={navigating}>
        <SearchField value={search} onChange={setSearch} placeholder="Search name, phone, username" />
        <TextField select label="Status" value={filter.status} onChange={(e) => go({ status: e.target.value as EmployeeStatus })}>
          {(Object.keys(STATUS_LABEL) as EmployeeStatus[]).map((s) => (
            <MenuItem key={s} value={s}>
              {STATUS_LABEL[s]}
            </MenuItem>
          ))}
        </TextField>
        <TextField select label="Role" value={filter.roleId} onChange={(e) => go({ roleId: e.target.value })}>
          <MenuItem value="">All roles</MenuItem>
          {allRoles.map((r) => (
            <MenuItem key={r.id} value={String(r.id)}>
              {roleLabel(r.name)}
            </MenuItem>
          ))}
        </TextField>
      </FilterBar>

      <DataTable
        ariaLabel="Employees"
        columns={columns}
        data={rows}
        getRowId={(r) => String(r.id)}
        rowSx={(r) => (r.isActive ? undefined : { "& td": { color: ui.muted } })}
        emptyState={
          filtered ? (
            <EmptyState icon={<Users size={24} />} title="No one matches" hint="Try a different search, status or role." />
          ) : (
            <EmptyState
              icon={<Users size={24} />}
              title="No employees yet"
              hint="Add your team. Only people who use the till or the back office need a login."
              action={
                <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => open({ kind: "form", editing: null })}>
                  Add employee
                </Button>
              }
            />
          )
        }
      />

      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={closeMenu}>
        {m && !m.account ? (
          <MenuItem onClick={() => (closeMenu(), open({ kind: "login", employee: m }))}>
            <ListItemIcon>
              <UserPlus size={16} />
            </ListItemIcon>
            Add login
          </MenuItem>
        ) : null}
        {m?.account && me.isAdmin && canManage(me, m) && !isMe(me, m) ? (
          <MenuItem onClick={() => (closeMenu(), open({ kind: "role", employee: m }))}>
            <ListItemIcon>
              <ShieldCheck size={16} />
            </ListItemIcon>
            Change role
          </MenuItem>
        ) : null}
        {m && !isMe(me, m) ? (
          <MenuItem
            onClick={() => {
              closeMenu();
              if (m.isActive) setConfirm({ kind: "deactivate", employee: m });
              else run(() => setEmployeeActiveAction({ id: m.id, active: true }), `${m.name} reactivated`);
            }}
          >
            <ListItemIcon>
              <Power size={16} />
            </ListItemIcon>
            {m.isActive ? "Deactivate" : "Reactivate"}
          </MenuItem>
        ) : null}
        {m && !isMe(me, m) ? (
          <MenuItem onClick={() => (closeMenu(), setConfirm({ kind: "delete", employee: m }))} sx={{ color: "error.main" }}>
            <ListItemIcon sx={{ color: "error.main" }}>
              <Trash2 size={16} />
            </ListItemIcon>
            Delete
          </MenuItem>
        ) : null}
      </Menu>

      {dialog?.kind === "form" ? (
        <EmployeeForm
          key={dialog.key}
          editing={dialog.editing}
          roles={assignableRoles}
          canSeeSalary={me.canSeeSalary}
          isAdmin={me.isAdmin}
          passwordMinLength={passwordMinLength}
          onClose={() => setDialog(null)}
          onSaved={(row, created) => closeWith(created ? `${row.name} added` : `${row.name} saved`)}
        />
      ) : null}
      {dialog?.kind === "login" ? (
        <AddLoginDialog
          key={dialog.key}
          employee={dialog.employee}
          roles={assignableRoles}
          passwordMinLength={passwordMinLength}
          onClose={() => setDialog(null)}
          onSaved={(row) => closeWith(`Login created for ${row.name}`)}
        />
      ) : null}
      {dialog?.kind === "password" ? (
        <ResetPasswordDialog
          key={dialog.key}
          employee={dialog.employee}
          passwordMinLength={passwordMinLength}
          onClose={() => setDialog(null)}
          onDone={(row) => closeWith(`Password reset for ${row.name}`)}
        />
      ) : null}
      {dialog?.kind === "role" ? (
        <RoleDialog
          key={dialog.key}
          employee={dialog.employee}
          roles={assignableRoles}
          onClose={() => setDialog(null)}
          onDone={(row) => closeWith(`${row.name} is now ${roleLabel(row.account?.roleName ?? "")}`)}
        />
      ) : null}

      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.kind === "delete" ? "Delete employee?" : "Deactivate employee?"}
        message={
          confirm ? (
            confirm.kind === "delete" ? (
              <>
                <strong>{confirm.employee.name}</strong> will be removed from the list and their login disabled for good. Orders and
                history are kept.
              </>
            ) : (
              <>
                <strong>{confirm.employee.name}</strong>
                {confirm.employee.account ? " will be signed out within a minute and cannot log in until reactivated." : " will be marked inactive."}
              </>
            )
          ) : null
        }
        confirmLabel={confirm?.kind === "delete" ? "Delete" : "Deactivate"}
        tone="danger"
        loading={busy}
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          const c = confirm;
          if (!c) return;
          const e = c.employee;
          if (c.kind === "delete") run(() => deleteEmployeeAction({ id: e.id }), `${e.name} deleted`, () => setConfirm(null));
          else run(() => setEmployeeActiveAction({ id: e.id, active: false }), `${e.name} deactivated`, () => setConfirm(null));
        }}
      />
    </>
  );
}
