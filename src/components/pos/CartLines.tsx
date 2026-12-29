"use client";

import { memo, type ReactNode } from "react";
import Box from "@mui/material/Box";
import Button, { type ButtonProps } from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import { Minus, Plus, Trash2 } from "lucide-react";
import { modifierText, type LineModifier } from "@/server/pos/modifiers";
import type { Totals } from "@/server/pos/pricing";
import { srOnly, tabular, ui } from "@/theme/tokens";
import { MAX_QTY, taka } from "./cart-store";

/** Pieces shared by the new-order cart and the panel of a placed order. */

export function QtyStepper({
  quantity,
  onDec,
  onInc,
  onRemove,
  label,
  max = MAX_QTY,
  size = "sm",
}: {
  quantity: number;
  onDec?: () => void;
  onInc?: () => void;
  /** At one, "less" becomes "remove". */
  onRemove?: () => void;
  label: string;
  max?: number;
  size?: "sm" | "lg";
}) {
  const edge = size === "lg" ? 46 : 34;
  const btn = {
    width: edge,
    height: edge,
    p: 0,
    borderRadius: "9px",
    color: ui.text,
    "&:hover": { bgcolor: ui.hover },
    "&.Mui-disabled": { opacity: 0.35 },
    "@media (pointer: coarse)": { minWidth: 42, minHeight: 42 },
  } as const;
  const removes = quantity <= 1 && !!onRemove;
  const less = removes ? onRemove : onDec;
  return (
    <Box sx={{ display: "inline-flex", alignItems: "center", borderRadius: "11px", border: `1px solid ${ui.line}`, bgcolor: ui.surface }}>
      <IconButton aria-label={removes ? `Remove ${label}` : `One less ${label}`} onClick={less} disabled={!less} sx={btn}>
        {removes ? <Trash2 size={15} color={ui.bad} /> : <Minus size={16} />}
      </IconButton>
      <Typography component="span" sx={{ minWidth: 26, textAlign: "center", fontWeight: 700, fontSize: size === "lg" ? 17 : 15, ...tabular }}>
        <Box component="span" sx={srOnly}>
          Quantity{" "}
        </Box>
        {quantity}
      </Typography>
      <IconButton aria-label={`One more ${label}`} onClick={onInc} disabled={!onInc || quantity >= max} sx={btn}>
        <Plus size={16} />
      </IconButton>
    </Box>
  );
}

/** An order line: what it is on the left, what it costs and how many on the right. */
export const LineRow = memo(function LineRow({
  name,
  variant,
  modifiers,
  note,
  discount,
  total,
  onEdit,
  status,
  children,
}: {
  name: string;
  variant: string;
  modifiers: LineModifier[];
  note: string | null;
  /** Discount on the line (2dp string); "0.00" = none. */
  discount: string;
  total: string | null;
  onEdit?: () => void;
  status?: ReactNode;
  /** The quantity control. */
  children: ReactNode;
}) {
  const details = [variant, modifierText(modifiers)].filter(Boolean).join(" · ");
  const text = (
    <>
      <Typography component="span" sx={{ display: "block", fontWeight: 650, fontSize: 14.5, lineHeight: 1.35, overflowWrap: "anywhere" }}>
        {name}
      </Typography>
      {details ? (
        <Typography component="span" sx={{ display: "block", fontSize: 13, color: ui.muted, lineHeight: 1.4 }}>
          {details}
        </Typography>
      ) : null}
      {note ? (
        <Typography component="span" sx={{ display: "block", fontSize: 13, color: ui.accentInk, lineHeight: 1.4, overflowWrap: "anywhere" }}>
          “{note}”
        </Typography>
      ) : null}
    </>
  );
  return (
    <Box component="li" sx={{ listStyle: "none", display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", columnGap: 1.5, py: 1.25, borderBottom: `1px solid ${ui.line}`, "&:last-of-type": { borderBottom: 0 } }}>
      <Box sx={{ minWidth: 0 }}>
        {onEdit ? (
          <Box
            component="button"
            type="button"
            onClick={onEdit}
            aria-label={`Change ${name} ${variant}`}
            sx={{ all: "unset", display: "block", width: "100%", cursor: "pointer", borderRadius: "8px", "@media (hover: hover)": { "&:hover > span:first-of-type": { color: ui.primary } }, "&:focus-visible": { outline: `2px solid ${ui.primary}`, outlineOffset: 3 } }}
          >
            {text}
          </Box>
        ) : (
          text
        )}
        {status ? <Box sx={{ mt: 0.5, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 0.75 }}>{status}</Box> : null}
      </Box>
      <Box sx={{ display: "grid", justifyItems: "end", alignContent: "start", gap: 0.75 }}>
        <Box sx={{ textAlign: "right" }}>
          <Typography component="span" sx={{ display: "block", fontWeight: 700, fontSize: 14.5, ...tabular }}>
            {total ? taka(total) : "—"}
          </Typography>
          {Number(discount) > 0 ? (
            <Typography component="span" sx={{ display: "block", fontSize: 12.5, color: ui.good, ...tabular }}>
              −{taka(discount)}
            </Typography>
          ) : null}
        </Box>
        {children}
      </Box>
    </Box>
  );
});

export type TotalsView = Pick<
  Totals,
  "grossTotal" | "itemDiscountTotal" | "orderDiscountAmount" | "taxAmount" | "packagingCharge" | "serviceCharge" | "deliveryCharge" | "roundingAdjustment" | "total"
>;

function Row({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <Box sx={{ display: "flex", justifyContent: "space-between", gap: 2, fontSize: 14, lineHeight: 1.65, color: ui.muted }}>
      <span>{label}</span>
      <Box component="span" sx={{ color: tone ?? ui.text, fontWeight: 550, ...tabular }}>
        {value}
      </Box>
    </Box>
  );
}

/** Subtotal → discounts → tax → charges → rounding → total. Lines that are zero are left out. */
export function TotalsBlock({ totals, taxRate, taxInclusive, serviceRate, error }: { totals: TotalsView | null; taxRate: string | null; taxInclusive: boolean; serviceRate?: string; error?: string | null }) {
  const discount = totals ? (Number(totals.itemDiscountTotal) + Number(totals.orderDiscountAmount)).toFixed(2) : "0";
  const charge = (label: string, v: string) => (Number(v) > 0 ? <Row label={label} value={taka(v)} /> : null);
  const rounding = Number(totals?.roundingAdjustment ?? 0);
  return (
    <Box>
      {totals ? (
        <>
          <Row label="Subtotal" value={taka(totals.grossTotal)} />
          {Number(discount) > 0 ? <Row label="Discount" value={`−${taka(discount)}`} tone={ui.good} /> : null}
          {taxRate !== null ? <Row label={`VAT ${Number(taxRate)}%${taxInclusive ? " (included)" : ""}`} value={taka(totals.taxAmount)} /> : null}
          {charge(Number(serviceRate ?? 0) > 0 ? `Service charge ${Number(serviceRate)}%` : "Service charge", totals.serviceCharge)}
          {charge("Packaging", totals.packagingCharge)}
          {charge("Delivery", totals.deliveryCharge)}
          {rounding !== 0 ? <Row label="Rounding" value={`${rounding > 0 ? "+" : "−"}${taka(Math.abs(rounding).toFixed(2))}`} /> : null}
        </>
      ) : null}
      {error ? (
        <Typography role="alert" sx={{ fontSize: 14, color: ui.bad, fontWeight: 600, py: 0.5 }}>
          {error}
        </Typography>
      ) : null}
      <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 2, pt: 0.75 }}>
        <Typography component="span" sx={{ fontWeight: 700, fontSize: 16 }}>
          Total
        </Typography>
        <Typography component="span" sx={{ fontWeight: 750, fontSize: 26, letterSpacing: "-0.03em", lineHeight: 1.1, ...tabular }}>
          {taka(totals?.total ?? "0")}
        </Typography>
      </Box>
    </Box>
  );
}

/** Large action at the foot of the order; shows a spinner in place of its icon while `loading`. */
export function PanelButton({ loading, startIcon, children, sx, ...props }: Omit<ButtonProps, "loading"> & { loading?: boolean }) {
  return (
    <Button
      size="large"
      startIcon={loading ? <CircularProgress size={17} sx={{ color: "inherit" }} /> : startIcon}
      sx={[{ minHeight: 52, fontSize: 15.5, fontWeight: 650, px: 1.5, "& .MuiButton-startIcon": { mr: 0.75 }, ...tabular }, ...(Array.isArray(sx) ? sx : [sx])]}
      {...props}
    >
      {children}
    </Button>
  );
}
