"use client";

import { PAGE_SIZE_OPTIONS } from "@/lib/page-size";
import { useEffect, useMemo, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Alert from "@mui/material/Alert";
import InputAdornment from "@mui/material/InputAdornment";
import LinearProgress from "@mui/material/LinearProgress";
import MenuItem from "@mui/material/MenuItem";
import Snackbar from "@mui/material/Snackbar";
import TablePagination from "@mui/material/TablePagination";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { ReceiptText, Search } from "lucide-react";
import DataTable from "@/components/admin/DataTable";
import PageHeader from "@/components/admin/PageHeader";
import DateRangeFilter from "@/components/dashboard/DateRangeFilter";
import type { DashboardPreset } from "@/components/dashboard/range";
import { paymentLabel } from "@/components/dashboard/chart-utils";
import CancelOrderDialog from "@/components/orders/CancelOrderDialog";
import RefundDialog from "@/components/orders/RefundDialog";
import { usePrinting } from "@/components/pos/use-printing";
import { ORDER_DATE_FILTER_CAPTION } from "@/lib/copy";
import { formatBDT } from "@/lib/money";
import type { OrderDetail, OrderListRow, OrderListTotals } from "@/server/orders/queries";
import {
  ordersUrlParams,
  PAYMENT_METHODS,
  SEARCH_MAX,
  type OrdersUrlState,
  type PageSize,
} from "@/server/orders/schemas";
import { brand } from "@/theme/theme";
import OrderDetailDrawer, { fmtDateTime, OrderChip, orderPlace } from "./OrderDetailDrawer";

const STATUS_OPTIONS: { value: OrdersUrlState["status"]; label: string }[] = [
  { value: null, label: "All statuses" },
  { value: "OPEN", label: "Open (unpaid)" },
  { value: "COMPLETED", label: "Completed" },
  { value: "PARTIALLY_REFUNDED", label: "Partly refunded" },
  { value: "REFUNDED", label: "Refunded" },
  { value: "CANCELLED", label: "Cancelled" },
];

type Props = {
  rows: OrderListRow[];
  total: number;
  totals: OrderListTotals;
  state: OrdersUrlState;
  range: { preset: DashboardPreset; from: string; to: string; label: string; params: Record<string, string> };
  cashiers: { id: number; name: string }[];
  can: { print: boolean; cancel: boolean; refund: boolean };
};

/** Orders page: URL-driven filters + server-paginated table; a row opens the detail drawer. */
export default function OrdersClient({ rows, total, totals, state, range, cashiers, can }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const [navigating, startNav] = useTransition();
  const [search, setSearch] = useState(state.search);
  const [openId, setOpenId] = useState<number | null>(null);
  const printing = usePrinting();
  // Refund / cancel dialogs: the order stays set while a dialog animates closed.
  const [action, setAction] = useState<{ kind: "refund" | "cancel"; order: OrderDetail; reload: () => void } | null>(null);
  const [actionOpen, setActionOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const openAction = (kind: "refund" | "cancel") => (order: OrderDetail, reload: () => void) => {
    setAction({ kind, order, reload });
    setActionOpen(true);
  };
  /** The open order changed: refresh the drawer and the table. */
  const changed = (message: string) => {
    action?.reload();
    router.refresh();
    setToast(message);
  };

  const go = (next: Partial<OrdersUrlState>) => {
    // Picking a status (or clearing filters) replaces the dashboard's payment=UNPAID shortcut.
    const s: OrdersUrlState = { ...state, search, page: 1, ...("status" in next ? { payment: null } : {}), ...next };
    const qs = new URLSearchParams({ ...range.params, ...ordersUrlParams(s) });
    startNav(() => router.push(`${pathname}?${qs.toString()}`, { scroll: false }));
  };

  // Debounce the search box into the URL.
  useEffect(() => {
    if (search === state.search) return;
    const t = setTimeout(() => go({ search }), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `go` closes over the latest filter
  }, [search]);

  const columns = useMemo<ColumnDef<OrderListRow>[]>(
    () => [
      {
        id: "invoice",
        header: "Invoice",
        cell: ({ row }) => (
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontWeight: 800, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{row.original.invoiceNo}</Typography>
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              {orderPlace(row.original)}
            </Typography>
          </Box>
        ),
      },
      {
        id: "time",
        header: "Placed",
        cell: ({ row }) => (
          <Typography variant="body2" sx={{ whiteSpace: "nowrap" }}>
            {fmtDateTime(row.original.createdAt)}
          </Typography>
        ),
      },
      {
        accessorKey: "cashierName",
        header: "Cashier",
        meta: { hideOnMobile: true },
        cell: ({ getValue }) => <Typography variant="body2">{getValue<string>()}</Typography>,
      },
      {
        accessorKey: "itemCount",
        header: "Items",
        meta: { align: "right", hideOnMobile: true },
        cell: ({ getValue }) => <Typography sx={{ fontVariantNumeric: "tabular-nums" }}>{getValue<number>()}</Typography>,
      },
      {
        id: "methods",
        header: "Paid by",
        meta: { hideOnMobile: true },
        cell: ({ row }) => (
          <Typography variant="body2" sx={{ color: row.original.methods.length ? "text.primary" : "text.secondary" }}>
            {row.original.methods.length ? row.original.methods.map(paymentLabel).join(" + ") : "—"}
          </Typography>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => (
          <Box sx={{ display: "flex", gap: 0.5, flexWrap: "wrap" }}>
            <OrderChip value={row.original.status} />
            {row.original.paymentStatus === "UNPAID" && row.original.status !== "CANCELLED" ? (
              <OrderChip value="UNPAID" kind="payment" />
            ) : null}
          </Box>
        ),
      },
      {
        id: "total",
        header: "Total",
        meta: { align: "right" },
        cell: ({ row }) => (
          <Box>
            <Typography sx={{ fontWeight: 700, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
              {formatBDT(row.original.total)}
            </Typography>
            {Number(row.original.refundedAmount) > 0 ? (
              <Typography variant="caption" sx={{ color: brand.redDark, whiteSpace: "nowrap" }}>
                −{formatBDT(row.original.refundedAmount)} refunded
              </Typography>
            ) : null}
          </Box>
        ),
      },
    ],
    [],
  );

  const filtered = !!(state.search || state.cashierId || state.method || state.status || state.payment);
  const keep = ordersUrlParams({ ...state, search, page: 1 });

  return (
    <Box sx={{ maxWidth: 1360 }}>
      <PageHeader
        overline="Sales"
        title="Orders"
        description="Every order of this branch — search by invoice, customer or table. Dates are when the order was opened (Dhaka time)."
      />

      <Box sx={{ mb: 2 }}>
        <DateRangeFilter key={`${range.preset}:${range.from}:${range.to}`} preset={range.preset} from={range.from} to={range.to} label={range.label} keep={keep} />
        <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mt: 0.5 }}>
          {ORDER_DATE_FILTER_CAPTION}
        </Typography>
      </Box>

      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.5, mb: 2, position: "relative" }}>
        <TextField
          size="small"
          placeholder="Invoice, customer or table"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          sx={{ flex: "1 1 240px", maxWidth: 360, bgcolor: "background.paper" }}
          slotProps={{
            htmlInput: { "aria-label": "Search orders", maxLength: SEARCH_MAX },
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
          label="Cashier"
          value={state.cashierId ?? ""}
          onChange={(e) => go({ cashierId: e.target.value === "" ? null : Number(e.target.value) })}
          sx={{ minWidth: 170, bgcolor: "background.paper" }}
        >
          <MenuItem value="">All cashiers</MenuItem>
          {cashiers.map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          size="small"
          label="Payment"
          value={state.method ?? ""}
          onChange={(e) => go({ method: (e.target.value || null) as OrdersUrlState["method"] })}
          sx={{ minWidth: 150, bgcolor: "background.paper" }}
        >
          <MenuItem value="">All methods</MenuItem>
          {PAYMENT_METHODS.map((m) => (
            <MenuItem key={m} value={m}>
              {paymentLabel(m)}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          size="small"
          label="Status"
          value={state.status ?? ""}
          onChange={(e) => go({ status: (e.target.value || null) as OrdersUrlState["status"] })}
          sx={{ minWidth: 170, bgcolor: "background.paper" }}
        >
          {STATUS_OPTIONS.map((s) => (
            <MenuItem key={s.value ?? "all"} value={s.value ?? ""}>
              {s.label}
            </MenuItem>
          ))}
        </TextField>
        {filtered ? (
          <Button
            onClick={() => {
              setSearch("");
              go({ search: "", cashierId: null, method: null, status: null, payment: null });
            }}
          >
            Clear filters
          </Button>
        ) : null}
        {navigating ? (
          <LinearProgress aria-label="Loading orders" sx={{ position: "absolute", left: 0, right: 0, bottom: -8, height: 2, borderRadius: 1 }} />
        ) : null}
      </Box>

      <Box sx={{ opacity: navigating ? 0.6 : 1, transition: "opacity 120ms" }}>
        <DataTable
          ariaLabel="Orders"
          columns={columns}
          data={rows}
          footerRow={{
            invoice: (
              <Box>
                <span>Total · {totals.orders} {totals.orders === 1 ? "order" : "orders"}</span>
                {totals.cancelled > 0 ? (
                  <Typography variant="caption" component="div" sx={{ color: "text.secondary", fontWeight: 500 }}>
                    {totals.cancelled} cancelled not counted
                  </Typography>
                ) : null}
              </Box>
            ),
            itemCount: totals.items,
            total: (
              <Box>
                <span>{formatBDT(totals.total)}</span>
                {Number(totals.refunded) > 0 ? (
                  <Typography variant="caption" component="div" sx={{ color: brand.redDark, fontWeight: 500 }}>
                    −{formatBDT(totals.refunded)} refunded
                  </Typography>
                ) : null}
              </Box>
            ),
          }}
          getRowId={(r) => String(r.id)}
          onRowClick={(r) => setOpenId(r.id)}
          rowLabel={(r) => `Open order ${r.invoiceNo}`}
          rowSx={(r) => (r.status === "CANCELLED" ? { "& td": { color: "text.secondary" } } : undefined)}
          emptyState={
            <Box sx={{ display: "grid", justifyItems: "center", gap: 1 }}>
              <ReceiptText size={40} color={brand.muted} aria-hidden />
              <Typography sx={{ fontWeight: 700 }}>{filtered ? "No orders match these filters" : "No orders in this period"}</Typography>
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                {filtered ? "Try another search or clear the filters." : "Pick another date range above."}
              </Typography>
            </Box>
          }
        />
        {total > 0 ? (
          <TablePagination
            component="div"
            count={total}
            page={Math.min(state.page - 1, Math.max(0, Math.ceil(total / state.pageSize) - 1))}
            rowsPerPage={state.pageSize}
            rowsPerPageOptions={PAGE_SIZE_OPTIONS}
            onPageChange={(_, p) => go({ page: p + 1, search: state.search })}
            onRowsPerPageChange={(e) => go({ pageSize: Number(e.target.value) as PageSize, search: state.search })}
            labelRowsPerPage="Per page"
          />
        ) : null}
      </Box>

      <OrderDetailDrawer
        orderId={openId}
        onClose={() => setOpenId(null)}
        printing={printing}
        canPrint={can.print}
        canCancel={can.cancel}
        canRefund={can.refund}
        onCancel={can.cancel ? openAction("cancel") : undefined}
        onRefund={can.refund ? openAction("refund") : undefined}
      />
      <RefundDialog
        order={action?.kind === "refund" ? action.order : null}
        open={actionOpen && action?.kind === "refund"}
        printing={printing}
        onClose={() => setActionOpen(false)}
        onRefunded={(order, amount) => changed(`Refunded ${formatBDT(amount)} on ${order.invoiceNo}`)}
        onSlipPrinted={() => action?.reload()}
        onStale={() => {
          action?.reload();
          router.refresh();
        }}
      />
      <CancelOrderDialog
        order={action?.kind === "cancel" ? action.order : null}
        open={actionOpen && action?.kind === "cancel"}
        onClose={() => setActionOpen(false)}
        onCancelled={() => changed(`Order ${action?.order.invoiceNo ?? ""} cancelled`)}
      />
      <Snackbar
        open={toast !== null}
        autoHideDuration={4000}
        onClose={(_, reason) => reason !== "clickaway" && setToast(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
      >
        {toast ? (
          <Alert severity="success" variant="filled" onClose={() => setToast(null)} sx={{ width: "100%" }}>
            {toast}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Box>
  );
}
