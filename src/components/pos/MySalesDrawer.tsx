"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import Drawer from "@mui/material/Drawer";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import { Printer, ReceiptText, RotateCcw } from "lucide-react";
import { listOrdersAction } from "@/app/(admin)/admin/orders/actions";
import {
  DetailSkeleton,
  fmtTime,
  OrderChip,
  OrderDetailBody,
  orderPlace,
  useOrderDetail,
  usePrintActions,
} from "@/app/(admin)/admin/orders/OrderDetailDrawer";
import { paymentLabel } from "@/components/dashboard/chart-utils";
import DrawerHeader from "@/components/ui/DrawerHeader";
import EmptyState from "@/components/ui/EmptyState";
import SearchField from "@/components/ui/SearchField";
import { formatBDT } from "@/lib/money";
import type { OrderListRow, OrderListTotals } from "@/server/orders/queries";
import { tabular, ui } from "@/theme/tokens";
import type { Printing } from "./use-printing";

/** Today's Dhaka date as YYYY-MM-DD. */
export function dhakaToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

const PAGE_SIZE = 50;

type ListState = { rows: OrderListRow[]; total: number; totals: OrderListTotals | null; loading: boolean; error: string | null };

/**
 * POS "My sales": the signed-in cashier's paid orders placed today (Dhaka),
 * newest first, searchable by invoice; a tap opens the read-only detail with Reprint.
 * The server limits users without `orders.view_all` to their own orders anyway.
 */
export default function MySalesDrawer({ open, onClose, printing }: { open: boolean; onClose: () => void; printing: Printing }) {
  const [search, setSearch] = useState("");
  const [list, setList] = useState<ListState>({ rows: [], total: 0, totals: null, loading: false, error: null });
  const [selected, setSelected] = useState<number | null>(null);
  const seq = useRef(0);

  const load = useCallback(async (q: string, page: number) => {
    const n = ++seq.current;
    setList((l) => ({ ...l, loading: true, error: null, ...(page === 1 ? { rows: [] } : {}) }));
    let res: Awaited<ReturnType<typeof listOrdersAction>>;
    try {
      const today = dhakaToday();
      res = await listOrdersAction({ own: true, paidOnly: true, from: today, to: today, search: q.trim() || undefined, page, pageSize: PAGE_SIZE });
    } catch {
      res = { ok: false, error: "Couldn't reach the server. Please try again." };
    }
    if (n !== seq.current) return;
    if (!res.ok) {
      setList((l) => ({ ...l, loading: false, error: res.error }));
      return;
    }
    const data = res.data;
    setList((l) => {
      if (page === 1) return { rows: data.rows, total: data.total, totals: data.totals, loading: false, error: null };
      // A new sale shifts the pages: skip rows already shown.
      const seen = new Set(l.rows.map((r) => r.id));
      return { rows: [...l.rows, ...data.rows.filter((r) => !seen.has(r.id))], total: data.total, totals: data.totals, loading: false, error: null };
    });
  }, []);

  // (Re)load whenever the drawer opens or the search changes (debounced).
  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => void load(search, 1), search ? 300 : 0);
    return () => window.clearTimeout(t);
  }, [open, search, load]);

  const close = () => {
    onClose();
    setSelected(null);
  };

  return (
    <Drawer
      anchor="right"
      open={open}
      onClose={close}
      slotProps={{ paper: { sx: { width: { xs: "100%", sm: 460 }, display: "flex", flexDirection: "column" } } }}
    >
      {selected !== null ? (
        <SaleDetail id={selected} printing={printing} onBack={() => setSelected(null)} onClose={close} />
      ) : (
        <>
          <DrawerHeader title="My sales" subtitle="Paid today, newest first" onClose={close} />
          <Box sx={{ px: { xs: 2, sm: 2.5 }, pt: 2, pb: 1.25 }}>
            <SearchField value={search} onChange={(v) => setSearch(v.slice(0, 60))} placeholder="Search invoice" sx={{ width: { xs: "100%", sm: "100%" } }} />
          </Box>
          <Box sx={{ flex: 1, overflowY: "auto", px: { xs: 2, sm: 2.5 }, pb: 2 }}>
            {list.error ? (
              <Alert
                severity="error"
                action={
                  <Button color="inherit" size="small" startIcon={<RotateCcw size={16} />} onClick={() => void load(search, 1)}>
                    Retry
                  </Button>
                }
              >
                {list.error}
              </Alert>
            ) : list.loading && list.rows.length === 0 ? (
              <Box aria-busy="true" aria-label="Loading my sales">
                {Array.from({ length: 5 }, (_, i) => (
                  <Skeleton key={i} variant="rounded" height={68} sx={{ mb: 1, borderRadius: "14px" }} />
                ))}
              </Box>
            ) : list.rows.length === 0 ? (
              <EmptyState
                icon={<ReceiptText size={24} />}
                title={search.trim() ? "No sale matches that invoice" : "No sales yet today"}
                hint={search.trim() ? "Check the number and try again." : "Orders you take payment for show up here."}
              />
            ) : (
              <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1 }}>
                {list.rows.map((r) => (
                  <li key={r.id}>
                    <ButtonBase
                      onClick={() => setSelected(r.id)}
                      aria-label={`Open sale ${r.invoiceNo}`}
                      sx={{
                        width: "100%",
                        textAlign: "left",
                        p: 1.5,
                        borderRadius: "14px",
                        bgcolor: ui.surface,
                        border: `1px solid ${ui.line}`,
                        display: "flex",
                        gap: 1.5,
                        alignItems: "center",
                        "&:hover": { borderColor: ui.primary },
                        "&:focus-visible": { outline: `2px solid ${ui.primary}`, outlineOffset: 2 },
                      }}
                    >
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography component="span" sx={{ display: "block", fontWeight: 650, ...tabular }}>{r.invoiceNo}</Typography>
                        <Typography component="span" sx={{ display: "block", fontSize: 13.5, color: ui.muted }} noWrap>
                          {fmtTime(r.completedAt ?? r.createdAt)} · {orderPlace(r)} · {r.methods.map(paymentLabel).join(" + ")}
                        </Typography>
                      </Box>
                      <Box sx={{ textAlign: "right" }}>
                        <Typography component="span" sx={{ display: "block", fontWeight: 700, ...tabular }}>{formatBDT(r.total)}</Typography>
                        {r.paymentStatus !== "PAID" ? <OrderChip value={r.paymentStatus} kind="payment" /> : null}
                      </Box>
                    </ButtonBase>
                  </li>
                ))}
              </Box>
            )}
            {list.rows.length > 0 && list.rows.length < list.total ? (
              <Button fullWidth disabled={list.loading} onClick={() => void load(search, Math.floor(list.rows.length / PAGE_SIZE) + 1)} sx={{ mt: 1.5 }}>
                {list.loading ? "Loading…" : `Show more (${list.total - list.rows.length})`}
              </Button>
            ) : null}
          </Box>
          {list.totals ? (
            <Box sx={{ px: 2.5, py: 1.75, borderTop: `1px solid ${ui.line}` }}>
              <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 2 }}>
                <Typography sx={{ fontWeight: 700 }}>
                  Total sales
                  <Typography component="span" variant="body2" sx={{ color: "text.secondary", ml: 1 }}>
                    {list.totals.orders} {list.totals.orders === 1 ? "order" : "orders"}
                  </Typography>
                </Typography>
                <Typography sx={{ fontWeight: 750, fontSize: 21, letterSpacing: "-0.02em", ...tabular }}>{formatBDT(list.totals.total)}</Typography>
              </Box>
              {Number(list.totals.refunded) > 0 ? (
                <Typography variant="body2" sx={{ color: "text.secondary", textAlign: "right" }}>
                  Refunded {formatBDT(list.totals.refunded)}
                </Typography>
              ) : null}
            </Box>
          ) : null}
        </>
      )}
    </Drawer>
  );
}

/** Read-only detail of one sale with a Reprint button. */
function SaleDetail({ id, printing, onBack, onClose }: { id: number; printing: Printing; onBack: () => void; onClose: () => void }) {
  const { detail: d, error, reload } = useOrderDetail(id);
  const prints = usePrintActions(printing, d, reload);
  return (
    <>
      <DrawerHeader title={d?.invoiceNo ?? "Sale"} onBack={onBack} onClose={onClose} />
      <Box sx={{ flex: 1, overflowY: "auto" }}>
        {error ? (
          <Box sx={{ p: 3 }}>
            <Alert
              severity="error"
              action={
                <Button color="inherit" size="small" startIcon={<RotateCcw size={16} />} onClick={reload}>
                  Retry
                </Button>
              }
            >
              {error}
            </Alert>
          </Box>
        ) : d ? (
          <OrderDetailBody d={d} />
        ) : (
          <DetailSkeleton />
        )}
      </Box>
      {d && prints.isPaid ? (
        <Box sx={{ px: 2.5, py: 2, borderTop: `1px solid ${ui.line}` }}>
          <Button
            fullWidth
            variant="contained"
            startIcon={<Printer size={18} />}
            onClick={prints.reprint}
            disabled={prints.reprinting}
            size="large"
          >
            {prints.reprinting ? "Printing…" : "Reprint receipt"}
          </Button>
        </Box>
      ) : null}
      {prints.dialogs}
    </>
  );
}

