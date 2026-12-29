"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import MenuItem from "@mui/material/MenuItem";
import Switch from "@mui/material/Switch";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { Download, FileText, Image as ImageIcon, Lock, Pencil, Plus, ReceiptText, Tags, Trash2, Wallet } from "lucide-react";
import DateField from "@/components/ui/DateField";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import DataTable from "@/components/admin/DataTable";
import PageHeader from "@/components/admin/PageHeader";
import { paymentLabel } from "@/components/dashboard/chart-utils";
import { formatBDT } from "@/lib/money";
import type { ActionResult } from "@/server/action";
import type { ExpenseCategoryRow } from "@/server/expenses/categories";
import type { ExpenseList, ExpenseSummaryRow, ExpenseView } from "@/server/expenses/expenses";
import { EXPENSE_PAYMENT_METHODS, expensesUrlParams, type ExpensePaymentMethod, type ExpensesUrlState } from "@/server/expenses/schemas";
import { ui, tabular } from "@/theme/tokens";
import FilterBar from "@/components/admin/FilterBar";
import Pager from "@/components/admin/Pager";
import EmptyState from "@/components/ui/EmptyState";
import Panel from "@/components/ui/Panel";
import Segmented from "@/components/ui/Segmented";
import SearchField from "@/components/ui/SearchField";
import StatTile from "@/components/ui/StatTile";
import { useToast, type Toast } from "@/components/ui/Toast";
import { callAction } from "@/lib/call-action";
import { createExpenseCategoryAction, deleteExpenseAction, removeExpenseCategoryAction, updateExpenseCategoryAction } from "./actions";
import ExpenseForm, { isPdfUrl } from "./ExpenseForm";

/** "2031-05-10" → "10 May 2031" (a calendar date: formatted in UTC so it never shifts). */
const fmtYmd = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
/** "2031-05" → "May 2031". */
const fmtYm = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", month: "long", year: "numeric" });

/** Category manager: add, rename, (de)activate; a used category is deactivated instead of deleted. */
function CategoriesDialog({ categories, onClose, toast }: { categories: ExpenseCategoryRow[]; onClose: () => void; toast: (t: Toast) => void }) {
  const [busy, startBusy] = useTransition();
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);
  const router = useRouter();

  const run = <T,>(action: () => Promise<ActionResult<T>>, ok: (data: T) => string, after?: () => void) =>
    startBusy(async () => {
      const r = await callAction(action);
      if (r.ok) {
        setError(undefined);
        toast({ severity: "success", message: ok(r.data) });
        after?.();
        router.refresh();
      } else setError(r.fieldErrors?.name ?? r.error);
    });

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="exp-cat-title">
      <DialogTitle id="exp-cat-title">Expense categories</DialogTitle>
      <DialogContent sx={{ display: "grid", gap: 2 }}>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          Running costs only (rent, salary, electricity, gas, water). Ingredients go in Purchases.
        </Typography>
        {error ? <Alert severity="error">{error}</Alert> : null}
        <Box
          component="form"
          sx={{ display: "flex", gap: 1 }}
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => createExpenseCategoryAction({ name }),
              (c) => `${c.name} added`,
              () => setName(""),
            );
          }}
        >
          <TextField
            size="small"
            label="New category"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={busy}
            fullWidth
            slotProps={{ htmlInput: { maxLength: 80 } }}
          />
          <Button type="submit" variant="contained" disabled={busy || name.trim().length < 2} startIcon={<Plus size={16} />}>
            Add
          </Button>
        </Box>
        <Box sx={{ display: "grid", gap: 0.5 }}>
          {categories.map((c) => (
            <Box key={c.id} sx={{ display: "flex", alignItems: "center", gap: 1, py: 0.5, borderBottom: `1px solid ${ui.line}` }}>
              {editing?.id === c.id ? (
                <TextField
                  size="small"
                  autoFocus
                  value={editing.name}
                  onChange={(e) => setEditing({ id: c.id, name: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter")
                      run(
                        () => updateExpenseCategoryAction({ id: c.id, name: editing.name, isActive: c.isActive }),
                        (r) => `${r.name} saved`,
                        () => setEditing(null),
                      );
                    if (e.key === "Escape") setEditing(null);
                  }}
                  disabled={busy}
                  sx={{ flex: 1 }}
                  slotProps={{ htmlInput: { maxLength: 80, "aria-label": `Rename ${c.name}` } }}
                />
              ) : (
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 600, color: c.isActive ? "text.primary" : "text.secondary" }}>{c.name}</Typography>
                  <Typography variant="caption" sx={{ color: "text.secondary" }}>
                    {c.expenseCount} expense{c.expenseCount === 1 ? "" : "s"}
                    {c.isActive ? "" : " · inactive"}
                  </Typography>
                </Box>
              )}
              <Tooltip title={c.isActive ? "Active" : "Inactive"}>
                <Switch
                  size="small"
                  checked={c.isActive}
                  disabled={busy}
                  slotProps={{ input: { "aria-label": `${c.name} active` } }}
                  onChange={(_, v) =>
                    run(
                      () => updateExpenseCategoryAction({ id: c.id, name: c.name, isActive: v }),
                      (r) => `${r.name} ${r.isActive ? "activated" : "deactivated"}`,
                    )
                  }
                />
              </Tooltip>
              {editing?.id === c.id ? (
                <Button
                  size="small"
                  disabled={busy}
                  onClick={() =>
                    run(
                      () => updateExpenseCategoryAction({ id: c.id, name: editing.name, isActive: c.isActive }),
                      (r) => `${r.name} saved`,
                      () => setEditing(null),
                    )
                  }
                >
                  Save
                </Button>
              ) : (
                <IconButton size="small" aria-label={`Rename ${c.name}`} disabled={busy} onClick={() => setEditing({ id: c.id, name: c.name })}>
                  <Pencil size={16} />
                </IconButton>
              )}
              <Tooltip title={c.expenseCount > 0 ? "In use, so it will be switched off" : "Delete"}>
                <span>
                  <IconButton
                    size="small"
                    aria-label={`Remove ${c.name}`}
                    disabled={busy || (!c.isActive && c.expenseCount > 0)}
                    sx={{ color: "error.main" }}
                    onClick={() =>
                      run(
                        () => removeExpenseCategoryAction({ id: c.id }),
                        (r) => (r.deleted ? `${c.name} deleted` : `${c.name} is in use, so it was switched off`),
                      )
                    }
                  >
                    <Trash2 size={16} />
                  </IconButton>
                </span>
              </Tooltip>
            </Box>
          ))}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {busy ? <CircularProgress size={16} /> : "Done"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function SummaryTable({ rows, mode }: { rows: ExpenseSummaryRow[]; mode: ExpensesUrlState["summary"] }) {
  if (rows.length === 0) return <Typography sx={{ color: "text.secondary", p: 2 }}>Nothing to summarise for these filters.</Typography>;
  return (
    <Table size="small" aria-label={mode === "monthly" ? "Expenses by month" : "Expenses by day"}>
      <TableHead>
        <TableRow>
          <TableCell sx={{ fontWeight: 700 }}>{mode === "monthly" ? "Month" : "Day"}</TableCell>
          <TableCell align="right" sx={{ fontWeight: 700 }}>
            Expenses
          </TableCell>
          <TableCell align="right" sx={{ fontWeight: 700 }}>
            Total
          </TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.period}>
            <TableCell>{mode === "monthly" ? fmtYm(r.period) : fmtYmd(r.period)}</TableCell>
            <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums" }}>
              {r.count}
            </TableCell>
            <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums", fontWeight: 700 }}>
              {formatBDT(r.amount)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

type Props = {
  list: ExpenseList;
  summary: ExpenseSummaryRow[];
  state: ExpensesUrlState;
  categories: ExpenseCategoryRow[];
  openShift: { id: number; registerName: string } | null;
  canDelete: boolean;
  today: string;
};

/** Expenses: URL-driven filters, totals strip, server-paged table, daily/monthly summary, CSV export. */
export default function ExpensesClient({ list, summary, state, categories, openShift, canDelete, today }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const [navigating, startNav] = useTransition();
  const [busy, startBusy] = useTransition();
  const [search, setSearch] = useState(state.search);
  const [dialog, setDialog] = useState<{ editing: ExpenseView | null; key: number } | null>(null);
  const [toDelete, setToDelete] = useState<ExpenseView | null>(null);
  const [catsOpen, setCatsOpen] = useState(false);
  const toast = useToast();

  const go = (next: Partial<ExpensesUrlState>) => {
    const qs = new URLSearchParams(expensesUrlParams({ ...state, page: 1, ...next }));
    startNav(() => router.push(`${pathname}${qs.size ? `?${qs.toString()}` : ""}`, { scroll: false }));
  };

  useEffect(() => {
    if (search.trim() === state.search) return;
    const t = setTimeout(() => {
      const qs = new URLSearchParams(expensesUrlParams({ ...state, page: 1, search: search.trim() }));
      startNav(() => router.replace(`${pathname}${qs.size ? `?${qs.toString()}` : ""}`, { scroll: false }));
    }, 300);
    return () => clearTimeout(t);
  }, [search, state, pathname, router]);

  const openDialog = (editing: ExpenseView | null) => setDialog((d) => ({ editing, key: (d?.key ?? 0) + 1 }));

  const columns = useMemo<ColumnDef<ExpenseView>[]>(
    () => [
      {
        id: "date",
        header: "Date",
        cell: ({ row }) => (
          <Box>
            <Typography variant="body2" sx={{ whiteSpace: "nowrap", fontWeight: 600 }}>
              {fmtYmd(row.original.date)}
            </Typography>
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              #{row.original.id}
            </Typography>
          </Box>
        ),
      },
      {
        id: "category",
        header: "Category",
        cell: ({ row }) => (
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="body2" sx={{ fontWeight: 700 }}>
              {row.original.categoryName}
            </Typography>
            {row.original.note ? (
              <Typography
                variant="caption"
                sx={{ color: "text.secondary", display: "block", maxWidth: 360, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
              >
                {row.original.note}
              </Typography>
            ) : null}
          </Box>
        ),
      },
      {
        id: "method",
        header: "Paid by",
        meta: { hideOnMobile: true },
        cell: ({ row }) => {
          const e = row.original;
          return (
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, flexWrap: "wrap" }}>
              <Typography variant="body2">{paymentLabel(e.paymentMethod)}</Typography>
              {e.register ? (
                <Tooltip title={`Till day #${e.register.sessionId} (${e.register.cashierName}, ${e.register.status === "OPEN" ? "open" : "closed"})`}>
                  <Chip
                    size="small"
                    icon={e.locked ? <Lock size={12} /> : <Wallet size={12} />}
                    label="Till"
                    sx={{ bgcolor: ui.sunken, fontWeight: 600 }}
                  />
                </Tooltip>
              ) : null}
            </Box>
          );
        },
      },
      {
        id: "receipt",
        header: "Receipt",
        meta: { hideOnMobile: true },
        cell: ({ row }) => {
          const url = row.original.attachment;
          if (!url)
            return (
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                —
              </Typography>
            );
          return (
            <Button
              size="small"
              href={url}
              target="_blank"
              rel="noopener"
              startIcon={isPdfUrl(url) ? <FileText size={14} /> : <ImageIcon size={14} />}
              onClick={(ev) => ev.stopPropagation()}
            >
              {isPdfUrl(url) ? "PDF" : "Image"}
            </Button>
          );
        },
      },
      {
        id: "amount",
        header: "Amount",
        meta: { align: "right" },
        cell: ({ row }) => (
          <Typography sx={{ fontWeight: 700, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{formatBDT(row.original.amount)}</Typography>
        ),
      },
      {
        id: "actions",
        header: "Actions",
        meta: { align: "right", width: 110 },
        cell: ({ row }) => {
          const e = row.original;
          return (
            <Box sx={{ display: "inline-flex", gap: 0.5 }}>
              <Tooltip title="Edit">
                <span>
                  <IconButton size="small" aria-label={`Edit expense #${e.id}`} onClick={() => openDialog(e)} disabled={busy}>
                    <Pencil size={16} />
                  </IconButton>
                </span>
              </Tooltip>
              {canDelete ? (
                <Tooltip
                  title={
                    e.register?.status === "CLOSED"
                      ? "Paid from a closed day. Record a deposit instead."
                      : e.locked
                        ? "On another cashier's open day"
                        : "Delete"
                  }
                >
                  <span>
                    <IconButton
                      size="small"
                      aria-label={`Delete expense #${e.id}`}
                      disabled={busy || e.locked}
                      onClick={() => setToDelete(e)}
                      sx={{ color: "error.main" }}
                    >
                      <Trash2 size={16} />
                    </IconButton>
                  </span>
                </Tooltip>
              ) : null}
            </Box>
          );
        },
      },
    ],
    [busy, canDelete],
  );

  const filtered = !!(state.search || state.categoryId || state.method || state.from || state.to);
  const exportQs = new URLSearchParams(expensesUrlParams({ ...state, page: 1, pageSize: 25, summary: "daily" }));
  exportQs.set("format", "csv");
  const topCategories = list.byCategory.slice(0, 4);

  return (
    <>
      <PageHeader
        title="Expenses"
        description="Rent, salary, electricity, gas and other running costs. Ingredients go in Purchases."
        actions={
          <>
            <Button variant="outlined" startIcon={<Tags size={18} />} onClick={() => setCatsOpen(true)}>
              Categories
            </Button>
            <Button variant="outlined" startIcon={<Download size={18} />} href={`/api/reports/expenses?${exportQs.toString()}`} disabled={list.total === 0}>
              Export CSV
            </Button>
            <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => openDialog(null)}>
              Add expense
            </Button>
          </>
        }
      />

      <FilterBar label="expenses" loading={navigating}>
        <SearchField value={search} onChange={setSearch} placeholder="Search note or category" />
        <TextField
          select
          label="Category"
          value={state.categoryId ?? ""}
          onChange={(e) => go({ categoryId: e.target.value === "" ? null : Number(e.target.value) })}
        >
          <MenuItem value="">All categories</MenuItem>
          {categories.map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.name}
              {c.isActive ? "" : " (inactive)"}
            </MenuItem>
          ))}
        </TextField>
        <TextField select label="Paid by" value={state.method ?? ""} onChange={(e) => go({ method: (e.target.value || null) as ExpensePaymentMethod | null })}>
          <MenuItem value="">Any method</MenuItem>
          {EXPENSE_PAYMENT_METHODS.map((m) => (
            <MenuItem key={m} value={m}>
              {paymentLabel(m)}
            </MenuItem>
          ))}
        </TextField>
        <DateField
          label="From"
          clearable

          value={state.from ?? ""}
          onChange={(v) => go({ from: v || null })}
          max={state.to ?? undefined}
        />
        <DateField
          label="To"
          clearable

          value={state.to ?? ""}
          onChange={(v) => go({ to: v || null })}
          min={state.from ?? undefined}
        />
        {filtered ? (
          <Button
            onClick={() => {
              setSearch("");
              go({ search: "", categoryId: null, method: null, from: null, to: null });
            }}
          >
            Clear filters
          </Button>
        ) : null}
      </FilterBar>

      <Box sx={{ display: "grid", gap: 1.75, mb: 2, gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(220px, 1fr) minmax(0, 2.4fr)" } }}>
        <StatTile
          label={filtered ? "Spent (matching)" : "Spent in total"}
          value={formatBDT(list.totalAmount)}
          caption={`${list.total} expense${list.total === 1 ? "" : "s"}`}
          icon={<Wallet size={16} />}
          tone="primary"
        />
        {topCategories.length > 0 ? (
          <Box sx={{ p: { xs: 1.75, sm: 2.25 }, borderRadius: "14px", border: `1px solid ${ui.line}`, bgcolor: ui.surface }}>
            <Typography sx={{ fontSize: 13.5, fontWeight: 550, color: ui.muted, mb: 1 }}>Biggest categories</Typography>
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
              {topCategories.map((c) => (
                <Chip
                  key={c.categoryId}
                  label={`${c.name} · ${formatBDT(c.amount)}`}
                  onClick={() => go({ categoryId: c.categoryId })}
                  sx={{ height: 36, bgcolor: ui.sunken, ...tabular }}
                />
              ))}
              {list.byCategory.length > topCategories.length ? (
                <Box sx={{ alignSelf: "center", fontSize: 13.5, color: ui.muted }}>and {list.byCategory.length - topCategories.length} more</Box>
              ) : null}
            </Box>
          </Box>
        ) : null}
      </Box>

      <Box sx={{ opacity: navigating ? 0.6 : 1, transition: "opacity 120ms" }}>
        <DataTable
          ariaLabel="Expenses"
          columns={columns}
          data={list.rows}
          getRowId={(r) => String(r.id)}
          emptyState={
            filtered ? (
              <EmptyState icon={<ReceiptText size={24} />} title="No expenses match these filters" hint="Try other filters or clear them." />
            ) : (
              <EmptyState
                icon={<ReceiptText size={24} />}
                title="No expenses yet"
                hint="Record rent, utilities and other running costs to see the true profit."
                action={
                  <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => openDialog(null)}>
                    Add expense
                  </Button>
                }
              />
            )
          }
        />
        <Pager
          total={list.total}
          page={state.page}
          pageSize={state.pageSize}
          onPage={(page) => go({ page })}
          onPageSize={(n) => go({ pageSize: n as ExpensesUrlState["pageSize"] })}
        />
      </Box>

      <Panel
        flush
        title="Summary"
        sx={{ mt: 2.5 }}
        action={
          <Segmented
            ariaLabel="Summary period"
            value={state.summary}
            onChange={(summary) => go({ summary, page: state.page })}
            options={[
              { value: "daily", label: "By day" },
              { value: "monthly", label: "By month" },
            ]}
          />
        }
      >
        <SummaryTable rows={summary} mode={state.summary} />
      </Panel>

      {dialog ? (
        <ExpenseForm
          key={dialog.key}
          editing={dialog.editing}
          categories={categories}
          openShift={openShift}
          today={today}
          onClose={() => setDialog(null)}
          onSaved={(row, created) => {
            setDialog(null);
            toast({ severity: "success", message: created ? `Expense #${row.id} added` : `Expense #${row.id} saved` });
            router.refresh();
          }}
        />
      ) : null}

      {catsOpen ? <CategoriesDialog categories={categories} onClose={() => setCatsOpen(false)} toast={toast} /> : null}

      <ConfirmDialog
        open={toDelete !== null}
        title="Delete expense?"
        message={
          toDelete ? (
            <>
              <strong>
                {toDelete.categoryName} · {formatBDT(toDelete.amount)}
              </strong>{" "}
              on {fmtYmd(toDelete.date)} will be removed from the list and totals.
              {toDelete.register ? " Its cash will be put back in the till." : ""}
            </>
          ) : null
        }
        confirmLabel="Delete"
        tone="danger"
        loading={busy}
        onClose={() => setToDelete(null)}
        onConfirm={() => {
          const e = toDelete;
          if (!e) return;
          startBusy(async () => {
            const r = await callAction(() => deleteExpenseAction({ id: e.id }));
            toast(r.ok ? { severity: "success", message: `Expense #${e.id} deleted` } : { severity: "error", message: r.error });
            setToDelete(null);
            if (r.ok) router.refresh();
          });
        }}
      />
    </>
  );
}
