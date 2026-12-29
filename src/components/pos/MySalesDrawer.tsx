"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import Skeleton from "@mui/material/Skeleton";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { ArrowLeft, Printer, ReceiptText, RotateCcw, Search, X } from "lucide-react";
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
import { formatBDT } from "@/lib/money";
import type { OrderListRow, OrderListTotals } from "@/server/orders/queries";
import { brand } from "@/theme/theme";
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
      slotProps={{ paper: { sx: { width: { xs: "100%", sm: 480 }, bgcolor: brand.cream, display: "flex", flexDirection: "column" } } }}
    >
      {selected !== null ? (
        <SaleDetail id={selected} printing={printing} onBack={() => setSelected(null)} onClose={close} />
      ) : (
        <>
          <Header title="My sales" subtitle="Paid today · newest first" onClose={close} />
          <Box sx={{ px: 2.5, pt: 2, pb: 1 }}>
            <TextField
              fullWidth
              size="small"
              placeholder="Search invoice"
              value={search}
              onChange={(e) => setSearch(e.target.value.slice(0, 60))}
              sx={{ bgcolor: "#FFFFFF" }}
              slotProps={{
                htmlInput: { "aria-label": "Search my sales by invoice", maxLength: 60 },
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <Search size={16} />
                    </InputAdornment>
                  ),
                },
              }}
            />
          </Box>
          <Box sx={{ flex: 1, overflowY: "auto", px: 2.5, pb: 2 }}>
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
              <Box sx={{ display: "grid", justifyItems: "center", gap: 1, py: 6, textAlign: "center" }}>
                <ReceiptText size={40} color={brand.muted} aria-hidden />
                <Typography sx={{ fontWeight: 700 }}>{search.trim() ? "No sale matches that invoice" : "No sales yet today"}</Typography>
                <Typography variant="body2" sx={{ color: "text.secondary" }}>
                  {search.trim() ? "Check the number and try again." : "Orders you take payment for show up here."}
                </Typography>
              </Box>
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
                        bgcolor: "#FFFFFF",
                        border: 1,
                        borderColor: "divider",
                        display: "flex",
                        gap: 1.5,
                        alignItems: "center",
                        "&:hover": { borderColor: brand.saffron },
                      }}
                    >
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography sx={{ fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>{r.invoiceNo}</Typography>
                        <Typography variant="body2" sx={{ color: "text.secondary" }} noWrap>
                          {fmtTime(r.completedAt ?? r.createdAt)} · {orderPlace(r)} · {r.methods.map(paymentLabel).join(" + ")}
                        </Typography>
                      </Box>
                      <Box sx={{ textAlign: "right" }}>
                        <Typography sx={{ fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>{formatBDT(r.total)}</Typography>
                        {r.paymentStatus !== "PAID" ? <OrderChip value={r.paymentStatus} kind="payment" /> : null}
                      </Box>
                    </ButtonBase>
                  </li>
                ))}
              </Box>
            )}
            {list.rows.length > 0 && list.rows.length < list.total ? (
              <Button fullWidth disabled={list.loading} onClick={() => void load(search, Math.floor(list.rows.length / PAGE_SIZE) + 1)} sx={{ mt: 1.5, minHeight: 44 }}>
                {list.loading ? "Loading…" : `Show more (${list.total - list.rows.length})`}
              </Button>
            ) : null}
          </Box>
          {list.totals ? (
            <Box sx={{ px: 2.5, py: 1.5, bgcolor: "#FFFFFF", borderTop: 1, borderColor: "divider" }}>
              <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 2 }}>
                <Typography sx={{ fontWeight: 700 }}>
                  Total sales
                  <Typography component="span" variant="body2" sx={{ color: "text.secondary", ml: 1 }}>
                    {list.totals.orders} {list.totals.orders === 1 ? "order" : "orders"}
                  </Typography>
                </Typography>
                <Typography sx={{ fontWeight: 800, fontSize: 22, fontVariantNumeric: "tabular-nums" }}>{formatBDT(list.totals.total)}</Typography>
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

function Header({ title, subtitle, onClose, onBack }: { title: string; subtitle?: string; onClose: () => void; onBack?: () => void }) {
  return (
    <Box
      sx={{
        px: 2.5,
        py: 2,
        display: "flex",
        alignItems: "center",
        gap: 1,
        bgcolor: brand.charcoal,
        color: brand.cream,
        backgroundImage: "radial-gradient(20rem 8rem at 0% 0%, rgba(178,58,40,0.55), transparent 70%)",
      }}
    >
      {onBack ? (
        <IconButton onClick={onBack} aria-label="Back to my sales" sx={{ color: brand.cream }}>
          <ArrowLeft size={22} />
        </IconButton>
      ) : (
        <ReceiptText size={22} color={brand.saffron} aria-hidden />
      )}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography component="h2" sx={{ fontFamily: "var(--font-display), Georgia, serif", fontSize: 22, lineHeight: 1.2 }} noWrap>
          {title}
        </Typography>
        {subtitle ? (
          <Typography variant="caption" sx={{ color: "rgba(251,246,238,0.7)" }}>
            {subtitle}
          </Typography>
        ) : null}
      </Box>
      <IconButton onClick={onClose} aria-label="Close my sales" sx={{ color: brand.cream }}>
        <X size={22} />
      </IconButton>
    </Box>
  );
}

/** Read-only detail of one sale with a Reprint button. */
function SaleDetail({ id, printing, onBack, onClose }: { id: number; printing: Printing; onBack: () => void; onClose: () => void }) {
  const { detail: d, error, reload } = useOrderDetail(id);
  const prints = usePrintActions(printing, d, reload);
  return (
    <>
      <Header title={d?.invoiceNo ?? "Sale"} subtitle="Read-only" onBack={onBack} onClose={onClose} />
      <Box sx={{ flex: 1, overflowY: "auto", bgcolor: "#FFFFFF" }}>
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
        <Box sx={{ px: 2.5, py: 2, borderTop: 1, borderColor: "divider" }}>
          <Button
            fullWidth
            variant="contained"
            startIcon={<Printer size={18} />}
            onClick={prints.reprint}
            disabled={prints.reprinting}
            sx={{ minHeight: 48 }}
          >
            {prints.reprinting ? "Printing…" : "Reprint receipt"}
          </Button>
        </Box>
      ) : null}
      {prints.dialogs}
    </>
  );
}

