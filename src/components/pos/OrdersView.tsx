"use client";

import { useState } from "react";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import CircularProgress from "@mui/material/CircularProgress";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import { ClipboardList, RefreshCw, SearchX } from "lucide-react";
import EmptyState from "@/components/ui/EmptyState";
import SearchField from "@/components/ui/SearchField";
import Segmented from "@/components/ui/Segmented";
import type { OpenOrderCard } from "@/server/pos/orders";
import type { OrderTypeKey } from "@/server/pos/schemas";
import { tabular, ui } from "@/theme/tokens";
import { taka } from "./cart-store";
import { elapsed, itemsLabel, orderTitle, OrderTypeIcon, StatusBadge } from "./order-ui";

/** Minutes after which a waiting order is pointed out. */
export const LONG_WAIT_MIN = 30;
export const minutesSince = (from: Date | string, now: number): number => (now - new Date(from).getTime()) / 60_000;

const FILTERS = [
  { value: "ALL", label: "All" },
  { value: "DINE_IN", label: "Dine-in" },
  { value: "TAKEAWAY", label: "Takeaway" },
  { value: "DELIVERY", label: "Delivery" },
] as const satisfies readonly { value: OrderTypeKey | "ALL"; label: string }[];

type Props = {
  orders: OpenOrderCard[];
  now: number;
  loading: boolean;
  loadingId: number | null;
  activeId: number | null;
  onRefresh: () => void;
  onSelect: (id: number) => void;
};

/** Unpaid orders of the shop, oldest first. */
export default function OrdersView({ orders, now, loading, loadingId, activeId, onRefresh, onSelect }: Props) {
  const [type, setType] = useState<OrderTypeKey | "ALL">("ALL");
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const shown = orders.filter((o) => (type === "ALL" || o.orderType === type) && (!q || `${orderTitle(o)} ${o.customerName ?? ""} ${o.invoiceNo}`.toLowerCase().includes(q)));
  return (
    <Box sx={{ display: "flex", flexDirection: "column", minHeight: 0, flex: 1 }}>
      <Box sx={{ px: { xs: 1.5, md: 2 }, pt: { xs: 1.5, md: 2 }, pb: 1.25, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1 }}>
        <Box sx={{ minWidth: 0, maxWidth: "100%", overflowX: "auto", scrollbarWidth: "none" }}>
          <Segmented ariaLabel="Show" value={type} options={FILTERS} onChange={setType} />
        </Box>
        <Box sx={{ flex: 1, minWidth: 200, display: "flex", gap: 1, justifyContent: "flex-end" }}>
          <SearchField value={query} onChange={setQuery} placeholder="Table, name or invoice" sx={{ flex: 1, maxWidth: { md: 320 }, width: "auto" }} />
          <IconButton aria-label="Refresh" onClick={onRefresh} disabled={loading} sx={{ border: `1px solid ${ui.line}`, bgcolor: ui.surface }}>
            {loading ? <CircularProgress size={18} /> : <RefreshCw size={18} />}
          </IconButton>
        </Box>
      </Box>
      <Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: { xs: 1.5, md: 2 }, pb: 2 }}>
        {shown.length === 0 ? (
          orders.length === 0 ? (
            <EmptyState icon={<ClipboardList size={24} />} title="No open orders" hint="Orders you send wait here until they are paid." />
          ) : (
            <EmptyState icon={<SearchX size={24} />} title="No order matches" hint="Try another type or search." />
          )
        ) : (
          <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1.25, gridTemplateColumns: "repeat(auto-fill, minmax(min(240px, 100%), 1fr))" }}>
            {shown.map((o) => {
              const active = o.id === activeId;
              const late = minutesSince(o.createdAt, now) >= LONG_WAIT_MIN;
              return (
                <li key={o.id}>
                  <ButtonBase
                    onClick={() => onSelect(o.id)}
                    disabled={loadingId !== null}
                    aria-current={active || undefined}
                    sx={{
                      display: "grid",
                      justifyContent: "stretch",
                      gap: 1.25,
                      width: "100%",
                      textAlign: "left",
                      p: 1.75,
                      borderRadius: "14px",
                      bgcolor: ui.surface,
                      border: `1px solid ${active ? ui.primary : ui.line}`,
                      boxShadow: active ? `0 0 0 1px ${ui.primary}` : ui.shadowSm,
                      "&:hover": { borderColor: ui.primary },
                      "&:focus-visible": { outline: `3px solid ${ui.primary}`, outlineOffset: 2 },
                    }}
                  >
                    <Box sx={{ display: "flex", alignItems: "center", gap: 1.25 }}>
                      <Box sx={{ width: 38, height: 38, flexShrink: 0, borderRadius: "11px", display: "grid", placeItems: "center", bgcolor: ui.sunken, color: ui.primary }}>
                        <OrderTypeIcon type={o.orderType} size={18} />
                      </Box>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography component="span" noWrap sx={{ display: "block", fontWeight: 700, fontSize: 15.5 }}>
                          {orderTitle(o)}
                        </Typography>
                        <Typography component="span" noWrap sx={{ display: "block", fontSize: 13, color: ui.muted }}>
                          {o.invoiceNo}
                          {o.tableNo && o.customerName ? ` · ${o.customerName}` : ""}
                        </Typography>
                      </Box>
                      {loadingId === o.id ? <CircularProgress size={18} /> : <StatusBadge status={o.status} />}
                    </Box>
                    <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 1 }}>
                      <Typography component="span" sx={{ fontSize: 13.5, color: late ? ui.accentInk : ui.muted, fontWeight: late ? 650 : 500 }}>
                        {elapsed(o.createdAt, now)} · {itemsLabel(o.itemCount)}
                      </Typography>
                      <Typography component="span" sx={{ fontWeight: 750, fontSize: 17, ...tabular }}>
                        {taka(o.total)}
                      </Typography>
                    </Box>
                  </ButtonBase>
                </li>
              );
            })}
          </Box>
        )}
      </Box>
    </Box>
  );
}
