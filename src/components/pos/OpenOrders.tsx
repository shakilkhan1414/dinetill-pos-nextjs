"use client";

import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import { motion } from "framer-motion";
import { ClipboardList, RefreshCw, ShoppingBag, Utensils, X } from "lucide-react";
import type { OpenOrderCard } from "@/server/pos/orders";
import { brand } from "@/theme/theme";
import { taka } from "./cart-store";
import { EmptyCart } from "./Cart";

export const STATUS_META: Record<string, { label: string; bg: string; fg: string }> = {
  PENDING: { label: "Pending", bg: brand.creamDeep, fg: brand.charcoal },
  PREPARING: { label: "Preparing", bg: "#FBE7C6", fg: "#7A4B00" },
  READY: { label: "Ready", bg: "#D9F0DF", fg: "#1E6B35" },
  SERVED: { label: "Served", bg: "#E4E0F5", fg: "#3F3576" },
  COMPLETED: { label: "Paid", bg: "#D9F0DF", fg: "#1E6B35" },
  CANCELLED: { label: "Cancelled", bg: "#F6D9D4", fg: brand.redDark },
};

export function StatusChip({ status, size = "small" }: { status: string; size?: "small" | "medium" }) {
  const m = STATUS_META[status] ?? { label: status, bg: brand.creamDeep, fg: brand.charcoal };
  return <Chip size={size} label={m.label} sx={{ bgcolor: m.bg, color: m.fg, fontWeight: 800 }} />;
}

/** "Table 4", the customer's name, or "Takeaway"/"Dine-in". */
export function orderTitle(o: { tableNo: string | null; customerName: string | null; orderType: string }): string {
  if (o.tableNo) return `Table ${o.tableNo}`;
  if (o.customerName) return o.customerName;
  return o.orderType === "TAKEAWAY" ? "Takeaway" : "Dine-in";
}

/** "just now", "12 min", "1 h 05". */
export function elapsed(from: Date | string, now: number): string {
  const mins = Math.max(0, Math.floor((now - new Date(from).getTime()) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, "0")}`;
}

type Props = {
  open: boolean;
  orders: OpenOrderCard[];
  now: number;
  loading: boolean;
  loadingId: number | null;
  activeId: number | null;
  onClose: () => void;
  onRefresh: () => void;
  onSelect: (id: number) => void;
};

/** Right drawer of unpaid orders of the branch, oldest first. */
export default function OpenOrders({ open, orders, now, loading, loadingId, activeId, onClose, onRefresh, onSelect }: Props) {
  return (
    <Drawer
      anchor="right"
      open={open}
      onClose={onClose}
      slotProps={{ paper: { sx: { width: { xs: "100%", sm: 440 }, bgcolor: brand.cream } } }}
    >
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
        <ClipboardList size={22} color={brand.saffron} />
        <Box sx={{ flex: 1 }}>
          <Typography variant="h5" component="h2" sx={{ fontSize: 22 }}>
            Open orders
          </Typography>
          <Typography variant="body2" sx={{ color: "rgba(251,246,238,0.7)" }}>
            {orders.length} unpaid
          </Typography>
        </Box>
        <IconButton aria-label="Refresh" onClick={onRefresh} disabled={loading} sx={{ color: brand.cream, width: 44, height: 44 }}>
          {loading ? <CircularProgress size={20} sx={{ color: "inherit" }} /> : <RefreshCw size={20} />}
        </IconButton>
        <IconButton aria-label="Close open orders" onClick={onClose} sx={{ color: brand.cream, width: 44, height: 44 }}>
          <X size={22} />
        </IconButton>
      </Box>
      <Box sx={{ flex: 1, overflowY: "auto", p: 1.5, display: "flex", flexDirection: "column", gap: 1.25 }}>
        {orders.length === 0 ? (
          <EmptyCart icon={<ClipboardList size={26} />} title="No open orders" body="Placed orders wait here until they are paid." />
        ) : (
          orders.map((o, i) => {
            const active = o.id === activeId;
            const mins = (now - new Date(o.createdAt).getTime()) / 60_000;
            return (
              <ButtonBase
                key={o.id}
                component={motion.button}
                nativeButton
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: Math.min(i, 8) * 0.025, duration: 0.18 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => onSelect(o.id)}
                disabled={loadingId !== null}
                sx={{
                  display: "block",
                  textAlign: "left",
                  width: "100%",
                  p: 1.75,
                  borderRadius: "16px",
                  bgcolor: "#fff",
                  border: 2,
                  borderColor: active ? "primary.main" : "transparent",
                  boxShadow: "0 1px 3px rgba(43,37,35,0.08)",
                  "&:hover": { boxShadow: "0 8px 20px rgba(43,37,35,0.10)" },
                  "&.Mui-focusVisible": { outline: `3px solid ${brand.saffron}` },
                }}
              >
                <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                  <Box
                    sx={{
                      width: 40,
                      height: 40,
                      borderRadius: "12px",
                      display: "grid",
                      placeItems: "center",
                      bgcolor: brand.creamDeep,
                      color: "primary.main",
                      flexShrink: 0,
                    }}
                  >
                    {o.orderType === "TAKEAWAY" ? <ShoppingBag size={19} /> : <Utensils size={19} />}
                  </Box>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 800, fontSize: 16 }} noWrap>
                      {orderTitle(o)}
                    </Typography>
                    <Typography variant="body2" sx={{ color: "text.secondary", fontWeight: 600 }} noWrap>
                      {o.invoiceNo} · {o.itemCount} {o.itemCount === 1 ? "item" : "items"}
                    </Typography>
                  </Box>
                  {loadingId === o.id ? <CircularProgress size={20} /> : <StatusChip status={o.status} />}
                </Box>
                <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", mt: 1.25 }}>
                  <Typography
                    variant="body2"
                    sx={{ fontWeight: 700, color: mins >= 30 ? "primary.main" : "text.secondary" }}
                  >
                    Open {elapsed(o.createdAt, now)}
                    {o.tableNo && o.customerName ? ` · ${o.customerName}` : ""}
                  </Typography>
                  <Typography sx={{ fontWeight: 800, fontSize: 18, fontVariantNumeric: "tabular-nums" }}>
                    {taka(o.total)}
                  </Typography>
                </Box>
              </ButtonBase>
            );
          })
        )}
      </Box>
    </Drawer>
  );
}
