"use client";

import { useEffect, useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Drawer from "@mui/material/Drawer";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { Contact, MapPin, NotebookPen, Pencil, Phone, Plus, Trash2 } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import DataTable from "@/components/admin/DataTable";
import FilterBar from "@/components/admin/FilterBar";
import PageHeader from "@/components/admin/PageHeader";
import Pager from "@/components/admin/Pager";
import { orderTypeLabel } from "@/components/pos/order-ui";
import DrawerHeader from "@/components/ui/DrawerHeader";
import EmptyState from "@/components/ui/EmptyState";
import SearchField from "@/components/ui/SearchField";
import StatTile, { StatGrid } from "@/components/ui/StatTile";
import { useToast } from "@/components/ui/Toast";
import { callAction } from "@/lib/call-action";
import { formatBDT } from "@/lib/money";
import type { CustomerCard, CustomerDetail, CustomerRow } from "@/server/customers/customers";
import type { CUSTOMER_SORTS } from "@/server/customers/schemas";
import { tabular, ui } from "@/theme/tokens";
import { createCustomerAction, deleteCustomerAction, getCustomerAction, updateCustomerAction } from "./actions";

type Sort = (typeof CUSTOMER_SORTS)[number];
type Filter = { search: string; sort: Sort; page: number; pageSize: number };

const SORT_LABELS: Record<Sort, string> = { recent: "Latest order", spent: "Most spent", orders: "Most orders", name: "Name" };
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Dhaka" });
const fmtDay = (d: Date | string) => day.format(new Date(d));

function CustomerForm({ customer, onClose, onSaved }: { customer: CustomerCard | null; onClose: () => void; onSaved: (c: CustomerCard) => void }) {
  const [v, setV] = useState({ name: customer?.name ?? "", phone: customer?.phone ?? "", address: customer?.address ?? "", note: customer?.note ?? "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    start(async () => {
      const r = await callAction(() => (customer ? updateCustomerAction({ id: customer.id, ...v }) : createCustomerAction(v)));
      if (r.ok) return onSaved(r.data);
      setErrors(r.fieldErrors ?? {});
      setError(r.fieldErrors && Object.keys(r.fieldErrors).length ? null : r.error);
    });
  };
  const field = (key: keyof typeof v, label: string, max: number, extra: object = {}) => (
    <TextField label={label} value={v[key]} onChange={(e) => setV({ ...v, [key]: e.target.value })} error={!!errors[key]} helperText={errors[key]} slotProps={{ htmlInput: { maxLength: max, autoComplete: "off", ...(key === "phone" ? { inputMode: "tel" } : {}) } }} {...extra} />
  );
  return (
    <Box component="form" onSubmit={submit} noValidate>
      <DialogTitle>{customer ? "Edit customer" : "Add customer"}</DialogTitle>
      <DialogContent sx={{ display: "grid", gap: 2, "&&": { pt: 1 } }}>
        {error ? <Alert severity="error">{error}</Alert> : null}
        {field("name", "Name", 100, { autoFocus: true })}
        {field("phone", "Phone", 30)}
        {field("address", "Delivery address", 500, { multiline: true, minRows: 2 })}
        {field("note", "Note", 500, { multiline: true })}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving} color="inherit">
          Cancel
        </Button>
        <Button type="submit" variant="contained" disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </DialogActions>
    </Box>
  );
}

function Detail({ id, version, onEdit, onDelete }: { id: number; version: number; onEdit: (c: CustomerCard) => void; onDelete: (c: CustomerCard) => void }) {
  const [state, setState] = useState<{ data: CustomerDetail | null; error: string | null }>({ data: null, error: null });
  useEffect(() => {
    let alive = true;
    void callAction(() => getCustomerAction({ id })).then((r) => {
      if (alive) setState(r.ok ? { data: r.data, error: null } : { data: null, error: r.error });
    });
    return () => {
      alive = false;
    };
  }, [id, version]);
  if (state.error) return <Alert severity="error" sx={{ m: 2.5 }}>{state.error}</Alert>;
  const c = state.data;
  if (!c) {
    return (
      <Box role="status" aria-label="Loading customer" sx={{ display: "grid", placeItems: "center", py: 8 }}>
        <CircularProgress size={28} />
      </Box>
    );
  }
  const average = c.orders ? (Number(c.spent) / c.orders).toFixed(2) : "0.00";
  const fact = (icon: React.ReactNode, text: string) => (
    <Box sx={{ display: "flex", gap: 1.25, fontSize: 14.5, "& svg": { flexShrink: 0, mt: "3px", color: ui.muted } }}>
      {icon}
      <Box sx={{ minWidth: 0, overflowWrap: "anywhere" }}>{text}</Box>
    </Box>
  );
  return (
    <>
      <Box sx={{ flex: 1, overflowY: "auto", p: { xs: 2, sm: 2.5 }, display: "grid", gap: 2.5, alignContent: "start" }}>
        <Box sx={{ display: "grid", gap: 0.75 }}>
          {fact(<Phone size={16} />, c.phone)}
          {c.address ? fact(<MapPin size={16} />, c.address) : null}
          {c.note ? fact(<NotebookPen size={16} />, c.note) : null}
        </Box>
        <StatGrid min={120}>
          <StatTile label="Orders" value={c.orders} />
          <StatTile label="Spent" value={formatBDT(c.spent)} caption={c.orders ? `${formatBDT(average)} on average` : undefined} />
        </StatGrid>
        {c.favourites.length ? (
          <Box component="section">
            <Typography component="h3" sx={{ fontSize: 15, fontWeight: 700, mb: 0.5 }}>
              Orders most
            </Typography>
            {c.favourites.map((f) => (
              <Box key={f.name} sx={{ display: "flex", justifyContent: "space-between", gap: 2, py: 0.75, borderBottom: `1px solid ${ui.line}`, fontSize: 14.5 }}>
                <span>{f.name}</span>
                <Box component="span" sx={{ color: ui.muted, ...tabular }}>
                  {f.quantity}×
                </Box>
              </Box>
            ))}
          </Box>
        ) : null}
        <Box component="section">
          <Typography component="h3" sx={{ fontSize: 15, fontWeight: 700, mb: 0.5 }}>
            Latest orders
          </Typography>
          {c.recentOrders.length ? (
            c.recentOrders.map((o) => (
              <Box key={o.id} sx={{ display: "flex", justifyContent: "space-between", gap: 2, py: 0.9, borderBottom: `1px solid ${ui.line}`, fontSize: 14.5 }}>
                <Box sx={{ minWidth: 0 }}>
                  <Box sx={{ fontWeight: 600, ...tabular }}>{o.invoiceNo}</Box>
                  <Box sx={{ fontSize: 13.5, color: ui.muted }}>
                    {fmtDay(o.createdAt)} · {orderTypeLabel(o.orderType)}
                    {o.status === "CANCELLED" ? " · cancelled" : o.status === "REFUNDED" ? " · refunded" : ""}
                  </Box>
                </Box>
                <Box sx={{ fontWeight: 600, ...tabular }}>{formatBDT(o.total)}</Box>
              </Box>
            ))
          ) : (
            <Typography sx={{ fontSize: 14.5, color: ui.muted }}>No orders yet.</Typography>
          )}
        </Box>
      </Box>
      <Box sx={{ display: "flex", gap: 1, px: { xs: 2, sm: 2.5 }, py: 1.75, borderTop: `1px solid ${ui.line}` }}>
        <Button color="error" startIcon={<Trash2 size={17} />} onClick={() => onDelete(c)}>
          Delete
        </Button>
        <Button variant="contained" startIcon={<Pencil size={17} />} onClick={() => onEdit(c)} sx={{ ml: "auto" }}>
          Edit
        </Button>
      </Box>
    </>
  );
}

/** Customer list: who orders, how often and how much; tap a row for their history. */
export default function CustomersClient({ list, filter }: { list: { rows: CustomerRow[]; total: number }; filter: Filter }) {
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const [navigating, startNav] = useTransition();
  const [search, setSearch] = useState(filter.search);
  const [open, setOpen] = useState<CustomerCard | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [version, setVersion] = useState(0);
  const [form, setForm] = useState<{ customer: CustomerCard | null } | null>(null);
  const [toDelete, setToDelete] = useState<CustomerCard | null>(null);
  const [deleting, startDelete] = useTransition();

  const go = (next: Partial<Filter>) => {
    const f = { ...filter, search: search.trim(), page: 1, ...next };
    const qs = new URLSearchParams();
    if (f.search) qs.set("q", f.search);
    if (f.sort !== "recent") qs.set("sort", f.sort);
    if (f.page > 1) qs.set("page", String(f.page));
    if (f.pageSize !== 25) qs.set("size", String(f.pageSize));
    startNav(() => router.replace(`${pathname}${qs.size ? `?${qs}` : ""}`, { scroll: false }));
  };
  const goRef = useRef(go);
  useEffect(() => {
    goRef.current = go;
  });
  useEffect(() => {
    if (search.trim() === filter.search) return;
    const t = window.setTimeout(() => goRef.current({}), 300);
    return () => window.clearTimeout(t);
  }, [search, filter.search]);

  const columns = useMemo<ColumnDef<CustomerRow>[]>(
    () => [
      { id: "name", header: "Name", cell: ({ row }) => <Box sx={{ fontWeight: 650 }}>{row.original.name}</Box> },
      { id: "phone", header: "Phone", cell: ({ row }) => <Box sx={tabular}>{row.original.phone}</Box> },
      { id: "orders", header: "Orders", meta: { align: "right" }, cell: ({ row }) => row.original.orders },
      { id: "spent", header: "Spent", meta: { align: "right" }, cell: ({ row }) => <strong>{formatBDT(row.original.spent)}</strong> },
      { id: "last", header: "Last order", meta: { align: "right" }, cell: ({ row }) => (row.original.lastOrderAt ? fmtDay(row.original.lastOrderAt) : "Never") },
    ],
    [],
  );

  return (
    <>
      <PageHeader
        title="Customers"
        description="People saved at the till or here: their phone, delivery address and order history."
        actions={
          <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => setForm({ customer: null })}>
            Add customer
          </Button>
        }
      />
      <FilterBar label="customers" loading={navigating}>
        <SearchField value={search} onChange={setSearch} placeholder="Name or phone" />
        <TextField select label="Sort by" className="wide" value={filter.sort} onChange={(e) => go({ sort: e.target.value as Sort })}>
          {Object.entries(SORT_LABELS).map(([value, label]) => (
            <MenuItem key={value} value={value}>
              {label}
            </MenuItem>
          ))}
        </TextField>
      </FilterBar>
      <DataTable
        ariaLabel="Customers"
        columns={columns}
        data={list.rows}
        getRowId={(r) => String(r.id)}
        onRowClick={(r) => {
          setOpen(r);
          setDrawer(true);
        }}
        rowLabel={(r) => `Open ${r.name}`}
        emptyState={
          filter.search ? (
            <EmptyState icon={<Contact size={24} />} title="No customer matches" hint="Try part of the name or the last digits of the phone." />
          ) : (
            <EmptyState icon={<Contact size={24} />} title="No customers yet" hint="Save a customer at the till with a delivery or phone order, or add one here." />
          )
        }
      />
      <Pager total={list.total} page={filter.page} pageSize={filter.pageSize} onPage={(page) => go({ page })} onPageSize={(pageSize) => go({ pageSize })} />

      <Drawer anchor="right" open={drawer} onClose={() => setDrawer(false)} slotProps={{ paper: { sx: { width: { xs: "100%", sm: 460 }, display: "flex", flexDirection: "column" } } }}>
        <DrawerHeader title={open?.name ?? "Customer"} onClose={() => setDrawer(false)} />
        {open ? <Detail key={open.id} id={open.id} version={version} onEdit={(customer) => setForm({ customer })} onDelete={setToDelete} /> : null}
      </Drawer>
      <Dialog open={form !== null} onClose={() => setForm(null)} maxWidth="xs" fullWidth>
        {form ? (
          <CustomerForm
            customer={form.customer}
            onClose={() => setForm(null)}
            onSaved={(c) => {
              setForm(null);
              setOpen((o) => (o?.id === c.id ? c : o));
              setVersion((n) => n + 1);
              toast({ severity: "success", message: `${c.name} saved` });
            }}
          />
        ) : null}
      </Dialog>
      <ConfirmDialog
        open={toDelete !== null}
        title={`Delete ${toDelete?.name ?? "customer"}?`}
        message="Their phone, address and note are removed for good. Past orders stay in your reports."
        confirmLabel="Delete"
        tone="danger"
        loading={deleting}
        onClose={() => setToDelete(null)}
        onConfirm={() =>
          startDelete(async () => {
            if (!toDelete) return;
            const r = await callAction(() => deleteCustomerAction({ id: toDelete.id }));
            setToDelete(null);
            if (r.ok) setDrawer(false);
            toast(r.ok ? { severity: "success", message: `${toDelete.name} deleted` } : { severity: "error", message: r.error });
          })
        }
      />
    </>
  );
}
