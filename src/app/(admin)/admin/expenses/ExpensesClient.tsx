"use client";

import DateField from "@/components/ui/DateField";
import { PAGE_SIZE_OPTIONS } from "@/lib/page-size";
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
import InputAdornment from "@mui/material/InputAdornment";
import LinearProgress from "@mui/material/LinearProgress";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import Snackbar from "@mui/material/Snackbar";
import Switch from "@mui/material/Switch";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableHead from "@mui/material/TableHead";
import TablePagination from "@mui/material/TablePagination";
import TableRow from "@mui/material/TableRow";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { Download, FileText, Image as ImageIcon, Lock, Pencil, Plus, ReceiptText, Search, Tags, Trash2, Wallet } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import DataTable from "@/components/admin/DataTable";
import PageHeader from "@/components/admin/PageHeader";
import { paymentLabel } from "@/components/dashboard/chart-utils";
import { formatBDT } from "@/lib/money";
import type { ActionResult } from "@/server/action";
import type { ExpenseCategoryRow } from "@/server/expenses/categories";
import type { ExpenseList, ExpenseSummaryRow, ExpenseView } from "@/server/expenses/expenses";
import {
  EXPENSE_PAYMENT_METHODS,
  expensesUrlParams,
  type ExpensePaymentMethod,
  type ExpensesUrlState,
} from "@/server/expenses/schemas";
import { brand } from "@/theme/theme";
import {
  createExpenseCategoryAction,
  deleteExpenseAction,
  removeExpenseCategoryAction,
  updateExpenseCategoryAction,
} from "./actions";
import ExpenseForm, { isPdfUrl } from "./ExpenseForm";

type Toast = { severity: "success" | "error" | "info"; message: string };

/** "2031-05-10" → "10 May 2031" (a calendar date: formatted in UTC so it never shifts). */
const fmtYmd = (ymd: string) =>
  new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
/** "2031-05" → "May 2031". */
const fmtYm = (ym: string) =>
  new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", month: "long", year: "numeric" });

async function call<T>(action: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await action();
  } catch {
    return { ok: false, error: "Could not reach the server. Please try again." };
  }
}

/** Category manager: add, rename, (de)activate; a used category is deactivated instead of deleted. */
function CategoriesDialog({ categories, onClose, toast }: { categories: ExpenseCategoryRow[]; onClose: () => void; toast: (t: Toast) => void }) {
  const [busy, startBusy] = useTransition();
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);
  const router = useRouter();

  const run = <T,>(action: () => Promise<ActionResult<T>>, ok: (data: T) => string, after?: () => void) =>
    startBusy(async () => {
      const r = await call(action);
      if (r.ok) {
        setError(undefined);
        toast({ severity: "success", message: ok(r.data) });
        after?.();
        router.refresh();
      } else setError(r.fieldErrors?.name ?? r.error);
    });

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="exp-cat-title">
      <DialogTitle id="exp-cat-title" sx={{ fontWeight: 700 }}>
        Expense categories
      </DialogTitle>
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
            run(() => createExpenseCategoryAction({ name }), (c) => `${c.name} added`, () => setName(""));
          }}
        >
          <TextField size="small" label="New category" value={name} onChange={(e) => setName(e.target.value)} disabled={busy} fullWidth slotProps={{ htmlInput: { maxLength: 80 } }} />
          <Button type="submit" variant="contained" disabled={busy || name.trim().length < 2} startIcon={<Plus size={16} />}>
            Add
          </Button>
        </Box>
        <Box sx={{ display: "grid", gap: 0.5 }}>
          {categories.map((c) => (
            <Box key={c.id} sx={{ display: "flex", alignItems: "center", gap: 1, py: 0.5, borderBottom: `1px solid ${brand.line}` }}>
              {editing?.id === c.id ? (
                <TextField
                  size="small"
                  autoFocus
                  value={editing.name}
                  onChange={(e) => setEditing({ id: c.id, name: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter")
                      run(() => updateExpenseCategoryAction({ id: c.id, name: editing.name, isActive: c.isActive }), (r) => `${r.name} saved`, () => setEditing(null));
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
                    run(() => updateExpenseCategoryAction({ id: c.id, name: c.name, isActive: v }), (r) => `${r.name} ${r.isActive ? "activated" : "deactivated"}`)
                  }
                />
              </Tooltip>
              {editing?.id === c.id ? (
                <Button
                  size="small"
                  disabled={busy}
                  onClick={() => run(() => updateExpenseCategoryAction({ id: c.id, name: editing.name, isActive: c.isActive }), (r) => `${r.name} saved`, () => setEditing(null))}
                >
                  Save
                </Button>
              ) : (
                <IconButton size="small" aria-label={`Rename ${c.name}`} disabled={busy} onClick={() => setEditing({ id: c.id, name: c.name })}>
                  <Pencil size={16} />
                </IconButton>
              )}
              <Tooltip title={c.expenseCount > 0 ? "In use — will be deactivated" : "Delete"}>
                <span>
                  <IconButton
                    size="small"
                    aria-label={`Remove ${c.name}`}
                    disabled={busy || (!c.isActive && c.expenseCount > 0)}
                    sx={{ color: "error.main" }}
                    onClick={() => run(() => removeExpenseCategoryAction({ id: c.id }), (r) => (r.deleted ? `${c.name} deleted` : `${c.name} is in use — deactivated`))}
                  >
                    <Trash2 size={16} />
                  </IconButton>
                </span>
              </Tooltip>
            </Box>
          ))}
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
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
  const [toast, setToast] = useState<Toast | null>(null);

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
              <Typography variant="caption" sx={{ color: "text.secondary", display: "block", maxWidth: 360, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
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
                <Tooltip title={`Register shift #${e.register.sessionId} (${e.register.cashierName}, ${e.register.status === "OPEN" ? "open" : "closed"})`}>
                  <Chip
                    size="small"
                    icon={e.locked ? <Lock size={12} /> : <Wallet size={12} />}
                    label="Register"
                    sx={{ bgcolor: brand.creamDeep, fontWeight: 600 }}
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
          if (!url) return <Typography variant="body2" sx={{ color: "text.secondary" }}>—</Typography>;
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
                      ? "Paid from a closed shift — record a deposit instead"
                      : e.locked
                        ? "On another cashier's open shift"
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
    <Box sx={{ maxWidth: 1360 }}>
      <PageHeader
        overline="Money out"
        title="Expenses"
        description="Running costs such as rent, salary, electricity, gas and water. Ingredients you buy (onion, oil, sauce, chicken) go in Purchases."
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

      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.5, mb: 2, position: "relative" }}>
        <TextField
          size="small"
          placeholder="Search note or category"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          sx={{ minWidth: 240, bgcolor: "background.paper" }}
          slotProps={{
            htmlInput: { "aria-label": "Search expenses", maxLength: 80 },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <Search size={16} />
                </InputAdornment>
              ),
            },
          }}
        />
        <TextField
          select
          size="small"
          label="Category"
          value={state.categoryId ?? ""}
          onChange={(e) => go({ categoryId: e.target.value === "" ? null : Number(e.target.value) })}
          sx={{ minWidth: 180, bgcolor: "background.paper" }}
        >
          <MenuItem value="">All categories</MenuItem>
          {categories.map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.name}
              {c.isActive ? "" : " (inactive)"}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          size="small"
          label="Paid by"
          value={state.method ?? ""}
          onChange={(e) => go({ method: (e.target.value || null) as ExpensePaymentMethod | null })}
          sx={{ minWidth: 140, bgcolor: "background.paper" }}
        >
          <MenuItem value="">Any method</MenuItem>
          {EXPENSE_PAYMENT_METHODS.map((m) => (
            <MenuItem key={m} value={m}>
              {paymentLabel(m)}
            </MenuItem>
          ))}
        </TextField>
        <DateField
          size="small"
          label="From"
          clearable
          fullWidth={false}
          value={state.from ?? ""}
          onChange={(v) => go({ from: v || null })}
          max={state.to ?? undefined}
          sx={{ bgcolor: "background.paper", width: 190 }}
        />
        <DateField
          size="small"
          label="To"
          clearable
          fullWidth={false}
          value={state.to ?? ""}
          onChange={(v) => go({ to: v || null })}
          min={state.from ?? undefined}
          sx={{ bgcolor: "background.paper", width: 190 }}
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
        {navigating ? (
          <LinearProgress aria-label="Loading expenses" sx={{ position: "absolute", left: 0, right: 0, bottom: -8, height: 2, borderRadius: 1 }} />
        ) : null}
      </Box>

      <Paper
        variant="outlined"
        sx={{ p: 2, mb: 2, borderRadius: "14px", display: "flex", flexWrap: "wrap", alignItems: "center", gap: { xs: 2, md: 4 } }}
        aria-label="Expense totals"
      >
        <Box>
          <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 600 }}>
            {filtered ? "Total (filtered)" : "Total (all time)"}
          </Typography>
          <Typography sx={{ fontSize: 26, fontWeight: 800, fontVariantNumeric: "tabular-nums", color: brand.redDark }}>
            {formatBDT(list.totalAmount)}
          </Typography>
          <Typography variant="caption" sx={{ color: "text.secondary" }}>
            {list.total} expense{list.total === 1 ? "" : "s"}
          </Typography>
        </Box>
        {topCategories.length > 0 ? (
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
            {topCategories.map((c) => (
              <Chip
                key={c.categoryId}
                label={`${c.name} · ${formatBDT(c.amount)}`}
                onClick={() => go({ categoryId: c.categoryId })}
                sx={{ bgcolor: brand.creamDeep, fontWeight: 600 }}
              />
            ))}
            {list.byCategory.length > topCategories.length ? (
              <Chip variant="outlined" label={`+${list.byCategory.length - topCategories.length} more`} />
            ) : null}
          </Box>
        ) : null}
      </Paper>

      <Box sx={{ opacity: navigating ? 0.6 : 1, transition: "opacity 120ms" }}>
        <DataTable
          ariaLabel="Expenses"
          columns={columns}
          data={list.rows}
          getRowId={(r) => String(r.id)}
          emptyState={
            <Box sx={{ display: "grid", justifyItems: "center", gap: 1 }}>
              <ReceiptText size={40} color={brand.muted} aria-hidden />
              <Typography sx={{ fontWeight: 700 }}>{filtered ? "No expenses match these filters" : "No expenses yet"}</Typography>
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                {filtered ? "Try other filters or clear them." : "Record rent, utilities and other running costs to see true profit."}
              </Typography>
              {filtered ? null : (
                <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => openDialog(null)} sx={{ mt: 1 }}>
                  Add expense
                </Button>
              )}
            </Box>
          }
        />
        {list.total > 0 ? (
          <TablePagination
            component="div"
            count={list.total}
            page={Math.min(state.page - 1, Math.max(0, Math.ceil(list.total / state.pageSize) - 1))}
            rowsPerPage={state.pageSize}
            rowsPerPageOptions={PAGE_SIZE_OPTIONS}
            onPageChange={(_, p) => go({ page: p + 1 })}
            onRowsPerPageChange={(e) => go({ pageSize: Number(e.target.value) as ExpensesUrlState["pageSize"] })}
            labelRowsPerPage="Per page"
          />
        ) : null}
      </Box>

      <Paper variant="outlined" sx={{ mt: 3, borderRadius: "14px", overflow: "hidden" }}>
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 2, p: 2, flexWrap: "wrap" }}>
          <Typography variant="h6" sx={{ fontWeight: 700 }}>
            Summary
          </Typography>
          <ToggleButtonGroup
            size="small"
            exclusive
            value={state.summary}
            onChange={(_, v) => v && go({ summary: v, page: state.page })}
            aria-label="Summary period"
          >
            <ToggleButton value="daily">Daily</ToggleButton>
            <ToggleButton value="monthly">Monthly</ToggleButton>
          </ToggleButtonGroup>
        </Box>
        <SummaryTable rows={summary} mode={state.summary} />
      </Paper>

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
            setToast({ severity: "success", message: created ? `Expense #${row.id} added` : `Expense #${row.id} saved` });
            router.refresh();
          }}
        />
      ) : null}

      {catsOpen ? <CategoriesDialog categories={categories} onClose={() => setCatsOpen(false)} toast={setToast} /> : null}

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
              {toDelete.register ? " Its cash will be put back on the open shift." : ""}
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
            const r = await call(() => deleteExpenseAction({ id: e.id }));
            setToast(r.ok ? { severity: "success", message: `Expense #${e.id} deleted` } : { severity: "error", message: r.error });
            setToDelete(null);
            if (r.ok) router.refresh();
          });
        }}
      />

      <Snackbar
        open={toast !== null}
        autoHideDuration={4000}
        onClose={(_, reason) => reason !== "clickaway" && setToast(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
      >
        {toast ? (
          <Alert severity={toast.severity} variant="filled" onClose={() => setToast(null)} sx={{ width: "100%" }}>
            {toast.message}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Box>
  );
}
