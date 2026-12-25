"use client";

import { memo, useEffect, useState, type Dispatch, type ReactNode } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import CircularProgress from "@mui/material/CircularProgress";
import Collapse from "@mui/material/Collapse";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import MenuItem from "@mui/material/MenuItem";
import Typography from "@mui/material/Typography";
import { AnimatePresence, motion } from "framer-motion";
import { Minus, NotebookPen, Plus, ShoppingBag, Trash2, Utensils, X } from "lucide-react";
import type { Totals } from "@/server/pos/pricing";
import { brand } from "@/theme/theme";
import { discountPercent } from "@/server/pos/pricing";
import { MAX_QTY, cartDiscount, previewTotals, taka, type Cart as CartState, type CartAction, type CartLine } from "./cart-store";
import type { PosSettings } from "./PosApp";

/* -------------------------------------------------------- shared pieces */

/** Hidden visually, still read by screen readers. */
const srOnly = {
  position: "absolute",
  // Explicit px: in MUI sx a bare 1 means 100% for width/height, and m: -1 is
  // a negative theme spacing — both would make this "hidden" label huge.
  width: "1px",
  height: "1px",
  p: 0,
  m: "-1px",
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
  border: 0,
} as const;

export function QtyStepper({
  quantity,
  onDec,
  onInc,
  decDisabled,
  incDisabled,
  label,
}: {
  quantity: number;
  onDec?: () => void;
  onInc?: () => void;
  decDisabled?: boolean;
  incDisabled?: boolean;
  label: string;
}) {
  const btn = {
    width: 32,
    height: 32,
    borderRadius: "10px",
    color: "text.primary",
    bgcolor: brand.cream,
    border: 1,
    borderColor: "divider",
    "&:hover": { bgcolor: brand.creamDeep },
    "&.Mui-disabled": { opacity: 0.35 },
  } as const;
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 0.25 }}>
      <IconButton aria-label={`One less ${label}`} onClick={onDec} disabled={decDisabled || !onDec} sx={btn}>
        <Minus size={15} />
      </IconButton>
      <Typography
        component="span"
        sx={{ width: 28, textAlign: "center", fontWeight: 800, fontSize: 16, fontVariantNumeric: "tabular-nums" }}
      >
        <Box component="span" sx={srOnly}>
          Quantity{" "}
        </Box>
        {quantity}
      </Typography>
      <IconButton
        aria-label={`One more ${label}`}
        onClick={onInc}
        disabled={incDisabled || !onInc || quantity >= MAX_QTY}
        sx={btn}
      >
        <Plus size={15} />
      </IconButton>
    </Box>
  );
}

type LineRowProps = {
  line: CartLine;
  lineTotal: string | null;
  canDiscount: boolean;
  dispatch: Dispatch<CartAction>;
  /** Read-only while a request for this cart is in flight. */
  disabled?: boolean;
};

/** Editable cart line: qty −/+, line total, remove. */
export const CartLineRow = memo(function CartLineRow({ line, lineTotal, dispatch, disabled = false }: LineRowProps) {
  const label = `${line.productName} ${line.variantName}`;
  return (
    <Box
      component={motion.li}
      layout="position"
      initial={{ opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -16, transition: { duration: 0.12 } }}
      transition={{ duration: 0.16 }}
      sx={{ listStyle: "none", py: 0.75, borderBottom: 1, borderColor: "divider" }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
        <Box sx={{ flex: 1, minWidth: 0, pr: 0.5 }}>
          <Typography sx={{ fontWeight: 700, fontSize: 15, lineHeight: 1.25, overflowWrap: "anywhere" }}>
            {line.productName}
          </Typography>
          <Typography variant="body2" sx={{ color: "text.secondary", fontWeight: 600 }}>
            {line.variantName}
          </Typography>
        </Box>
        <QtyStepper
          label={label}
          quantity={line.quantity}
          onDec={() => dispatch({ type: "decrement", key: line.key })}
          onInc={() => dispatch({ type: "increment", key: line.key })}
          decDisabled={disabled}
          incDisabled={disabled}
        />
        <Typography
          sx={{ width: 62, textAlign: "right", fontWeight: 800, fontSize: 15, fontVariantNumeric: "tabular-nums" }}
        >
          {lineTotal ? taka(lineTotal) : "—"}
        </Typography>
        <IconButton
          aria-label={`Remove ${label}`}
          onClick={() => dispatch({ type: "remove", key: line.key })}
          disabled={disabled}
          sx={{ width: 34, height: 34, color: "text.secondary", "&:hover": { color: "primary.main" } }}
        >
          <Trash2 size={16} />
        </IconButton>
      </Box>
    </Box>
  );
});

export type TotalsView = Pick<
  Totals,
  "grossTotal" | "itemDiscountTotal" | "orderDiscountAmount" | "taxAmount" | "packagingCharge" | "roundingAdjustment" | "total"
>;

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Box sx={{ display: "flex", justifyContent: "space-between", py: 0 }}>
      <Typography variant="body2" sx={{ color: strong ? "text.primary" : "text.secondary", fontWeight: 600 }}>
        {label}
      </Typography>
      <Typography variant="body2" sx={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
        {value}
      </Typography>
    </Box>
  );
}

/** Subtotal → discounts → tax → rounding → big total. */
export function TotalsBlock({
  totals,
  taxRate,
  taxInclusive,
  error,
}: {
  totals: TotalsView | null;
  taxRate: string | null;
  taxInclusive: boolean;
  error?: string | null;
}) {
  // Total rounding has no row of its own: it is folded into the discount (the lines still add up to the total).
  const discount = totals ? (Number(totals.itemDiscountTotal) + Number(totals.orderDiscountAmount) - Number(totals.roundingAdjustment)).toFixed(2) : "0";
  return (
    <Box sx={{ pt: 0.75 }}>
      {totals ? (
        <>
          <Row label="Subtotal" value={taka(totals.grossTotal)} />
          {Number(discount) !== 0 ? (
            <Row label="Discount" value={Number(discount) > 0 ? `-${taka(discount)}` : `+${taka(String(-Number(discount)))}`} />
          ) : null}
          {taxRate !== null ? (
            <Row
              label={`${taxInclusive ? "Incl. VAT" : "VAT"} ${Number(taxRate)}%`}
              value={taka(totals.taxAmount)}
            />
          ) : null}
          {Number(totals.packagingCharge) > 0 ? <Row label="Takeaway service charge" value={taka(totals.packagingCharge)} /> : null}
        </>
      ) : null}
      {error ? (
        <Typography role="alert" variant="body2" sx={{ color: "error.main", fontWeight: 600, py: 0.5 }}>
          {error}
        </Typography>
      ) : null}
      <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", pt: 0.25 }}>
        <Typography sx={{ fontWeight: 800, fontSize: 15 }}>Total</Typography>
        <Box
          component={motion.span}
          key={totals?.total ?? "-"}
          initial={{ opacity: 0.4, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.14 }}
          sx={{
            fontFamily: "var(--font-display), Georgia, serif",
            fontWeight: 700,
            fontSize: 26,
            lineHeight: 1,
            color: "primary.main",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {totals ? taka(totals.total) : "—"}
        </Box>
      </Box>
    </Box>
  );
}

export function EmptyCart({ icon, title, body }: { icon: ReactNode; title: string; body: string }) {
  return (
    <Box sx={{ height: "100%", display: "grid", placeItems: "center", textAlign: "center", px: 3 }}>
      <Box>
        <Box
          sx={{
            width: 64,
            height: 64,
            mx: "auto",
            mb: 1.5,
            borderRadius: "20px",
            display: "grid",
            placeItems: "center",
            bgcolor: brand.creamDeep,
            color: "primary.main",
          }}
        >
          {icon}
        </Box>
        <Typography sx={{ fontWeight: 700 }}>{title}</Typography>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          {body}
        </Typography>
      </Box>
    </Box>
  );
}

/** The % / ৳ symbol shown in a small rounded badge (discount type dropdown). */
function DiscountSymbol({ type }: { type: "PERCENT" | "FIXED" }) {
  return (
    <Box
      component="span"
      aria-label={type === "PERCENT" ? "Percentage" : "Amount"}
      sx={{
        display: "inline-grid",
        placeItems: "center",
        width: 26,
        height: 26,
        borderRadius: "8px",
        bgcolor: brand.creamDeep,
        color: "primary.main",
        fontWeight: 800,
        fontSize: 15,
        lineHeight: 1,
      }}
    >
      {type === "PERCENT" ? "%" : "৳"}
    </Box>
  );
}

/* ------------------------------------------------------------- the cart */

type CartProps = {
  cart: CartState;
  dispatch: Dispatch<CartAction>;
  settings: PosSettings;
  canDiscount: boolean;
  campaignOff: (productId: number, unitPrice: string) => string;
  /** The cashier's own max discount in % (e.g. "5.00"); a bigger discount cannot be placed from the cart. */
  discountLimit: string;
  placing: boolean;
  /** Freezes every cart input (defaults to `placing`) so the cart cannot change under an in-flight request. */
  locked?: boolean;
  onPlace: () => void;
  onClear: () => void;
};

const CLEAR_CONFIRM_MS = 4000;

/** New-order cart: order type, table/customer, lines, live totals, "Place order". */
export default function Cart({ cart, dispatch, settings, canDiscount, campaignOff, discountLimit, placing, locked, onPlace, onClear }: CartProps) {
  const isLocked = locked ?? placing;
  const [showNote, setShowNote] = useState(cart.note !== "");
  // "Clear" is two-step: the first tap arms it, a second tap within a few seconds clears.
  const [confirmClear, setConfirmClear] = useState(false);
  useEffect(() => {
    if (!confirmClear) return;
    const t = window.setTimeout(() => setConfirmClear(false), CLEAR_CONFIRM_MS);
    return () => window.clearTimeout(t);
  }, [confirmClear]);
  const preview = previewTotals(cart.lines, settings.pricing, cartDiscount(cart), cart.orderType, campaignOff);
  const discountPct = preview.totals ? Number(discountPercent(preview.totals)) : 0;
  const limitPct = Number(discountLimit);
  const overLimit = canDiscount && discountPct > limitPct + 0.01;
  const count = cart.lines.reduce((n, l) => n + l.quantity, 0);
  const tax = settings.pricing.taxEnabled ? settings.pricing.taxRate : null;

  return (
    <Box sx={{ display: "flex", flexDirection: "column", minHeight: 0, flex: 1 }}>
      <Box sx={{ px: 2, pt: 2, display: "flex", alignItems: "center", gap: 1 }}>
        <Box sx={{ flex: 1 }}>
          <Typography variant="h5" component="h2" sx={{ fontSize: 24, lineHeight: 1.1 }}>
            New order
          </Typography>
          <Typography variant="body2" sx={{ color: "text.secondary", fontWeight: 600 }}>
            {count === 0 ? "No items yet" : `${count} ${count === 1 ? "item" : "items"}`}
          </Typography>
        </Box>
        {cart.lines.length > 0 && confirmClear ? (
          <Box role="group" aria-label="Confirm clearing the cart" sx={{ display: "flex", gap: 0.5 }}>
            <Button onClick={() => setConfirmClear(false)} sx={{ minHeight: 44, color: "text.secondary" }}>
              Keep
            </Button>
            <Button
              variant="contained"
              color="error"
              autoFocus
              disabled={isLocked}
              onClick={() => {
                setConfirmClear(false);
                onClear();
              }}
              startIcon={<Trash2 size={16} />}
              sx={{ minHeight: 44 }}
            >
              Clear all
            </Button>
          </Box>
        ) : cart.lines.length > 0 ? (
          <Button
            onClick={() => setConfirmClear(true)}
            startIcon={<X size={16} />}
            sx={{ color: "text.secondary", minHeight: 44 }}
            disabled={isLocked}
          >
            Clear
          </Button>
        ) : null}
      </Box>

      <Box sx={{ px: 2, pt: 1.5, display: "flex", flexDirection: "column", gap: 1 }}>
        <ToggleButtonGroup
          exclusive
          fullWidth
          value={cart.orderType}
          disabled={isLocked}
          onChange={(_, v) => v && dispatch({ type: "setMeta", patch: { orderType: v } })}
          aria-label="Order type"
          sx={{
            bgcolor: brand.cream,
            p: 0.25,
            borderRadius: "12px",
            gap: 0.25,
            "& .MuiToggleButton-root": {
              border: 0,
              borderRadius: "9px !important",
              minHeight: 34,
              py: 0.25,
              fontWeight: 700,
              textTransform: "none",
              fontSize: 14,
              gap: 0.75,
              color: "text.secondary",
            },
            "& .Mui-selected": {
              bgcolor: "#fff !important",
              color: "primary.main !important",
              boxShadow: "0 1px 3px rgba(43,37,35,0.12)",
            },
          }}
        >
          <ToggleButton value="DINE_IN">
            <Utensils size={15} /> Dine-in
          </ToggleButton>
          <ToggleButton value="TAKEAWAY">
            <ShoppingBag size={15} /> Takeaway
          </ToggleButton>
        </ToggleButtonGroup>
        <Box sx={{ display: "flex", gap: 1 }}>
          <TextField
            size="small"
            label="Customer name"
            value={cart.customerName}
            disabled={isLocked}
            onChange={(e) => dispatch({ type: "setMeta", patch: { customerName: e.target.value } })}
            slotProps={{ htmlInput: { maxLength: 100 } }}
            sx={{ flex: 1 }}
          />
          <IconButton
            aria-label={showNote ? "Hide order note" : "Add order note"}
            aria-pressed={showNote}
            onClick={() => setShowNote((s) => !s)}
            sx={{
              width: 44,
              height: 44,
              borderRadius: "12px",
              border: 1,
              borderColor: "divider",
              color: cart.note ? "primary.main" : "text.secondary",
            }}
          >
            <NotebookPen size={17} />
          </IconButton>
        </Box>
        <Collapse in={showNote}>
          <TextField
            size="small"
            fullWidth
            label="Order note"
            value={cart.note}
            disabled={isLocked}
            onChange={(e) => dispatch({ type: "setMeta", patch: { note: e.target.value } })}
            slotProps={{ htmlInput: { maxLength: 500 } }}
          />
        </Collapse>
      </Box>

      <Box component={cart.lines.length === 0 ? "div" : "ul"} sx={{ flex: 1, minHeight: 0, overflowY: "auto", m: 0, mt: 1, px: 2, py: 0 }}>
        {cart.lines.length === 0 ? (
          <EmptyCart icon={<ShoppingBag size={26} />} title="Cart is empty" body="Tap a product to start an order." />
        ) : (
          <AnimatePresence initial={false}>
            {cart.lines.map((l, i) => (
              <CartLineRow
                key={l.key}
                line={l}
                lineTotal={preview.totals?.lines[i]?.lineTotal ?? null}
                canDiscount={canDiscount}
                dispatch={dispatch}
                disabled={isLocked}
              />
            ))}
          </AnimatePresence>
        )}
      </Box>

      {canDiscount && cart.lines.length > 0 ? (
        <Box sx={{ px: 2, py: 1, borderTop: 1, borderColor: "divider", bgcolor: "#fff", display: "flex", alignItems: "center", gap: 1 }}>
          <Typography sx={{ fontWeight: 800, fontSize: 14 }}>Discount</Typography>
          <TextField
            select
            size="small"
            value={cart.discountType}
            disabled={isLocked}
            onChange={(e) => dispatch({ type: "setMeta", patch: { discountType: e.target.value as "PERCENT" | "FIXED" } })}
            slotProps={{
              htmlInput: { "aria-label": "Discount type" },
              select: { renderValue: (v) => <DiscountSymbol type={v as "PERCENT" | "FIXED"} /> },
            }}
            sx={{ width: 84, flexShrink: 0 }}
          >
            <MenuItem value="PERCENT" sx={{ gap: 1.25 }}>
              <DiscountSymbol type="PERCENT" /> Percentage
            </MenuItem>
            <MenuItem value="FIXED" sx={{ gap: 1.25 }}>
              <DiscountSymbol type="FIXED" /> Amount
            </MenuItem>
          </TextField>
          <TextField
            size="small"
            placeholder="0"
            value={cart.discountValue}
            disabled={isLocked}
            onChange={(e) => dispatch({ type: "setMeta", patch: { discountValue: e.target.value.replace(/[^\d.]/g, "") } })}
            slotProps={{
              htmlInput: { inputMode: "decimal", maxLength: 10, "aria-label": "Discount amount" },
              input: { endAdornment: <InputAdornment position="end">{cart.discountType === "PERCENT" ? "%" : "৳"}</InputAdornment> },
            }}
            error={overLimit}
            sx={{ flex: 1, minWidth: 0 }}
          />
        </Box>
      ) : null}
      {overLimit ? (
        <Typography role="alert" variant="body2" sx={{ px: 2, pb: 0.75, bgcolor: "#fff", color: "error.main", fontWeight: 600 }}>
          Your discount limit is {Number(limitPct.toFixed(2))}%.
        </Typography>
      ) : null}

      <Box sx={{ px: 2, pb: 1.25, borderTop: 1, borderColor: "divider", bgcolor: "#fff", flexShrink: 0 }}>
        <TotalsBlock
          totals={cart.lines.length ? preview.totals : null}
          taxRate={tax}
          taxInclusive={settings.pricing.taxInclusive}
          error={preview.error}
        />
        <ButtonBase
          component={motion.button}
          nativeButton
          whileTap={{ scale: 0.98 }}
          onClick={onPlace}
          disabled={isLocked || cart.lines.length === 0 || preview.error !== null || overLimit}
          sx={{
            mt: 1,
            width: "100%",
            minHeight: 48,
            borderRadius: "14px",
            fontSize: 16,
            fontWeight: 800,
            letterSpacing: 0.2,
            color: "#fff",
            gap: 1.25,
            backgroundImage: `linear-gradient(135deg, ${brand.red} 0%, ${brand.redDark} 100%)`,
            boxShadow: "0 10px 22px rgba(142,44,30,0.28)",
            "&.Mui-disabled": { backgroundImage: "none", bgcolor: brand.creamDeep, color: brand.muted, boxShadow: "none" },
            "&.Mui-focusVisible": { outline: `3px solid ${brand.saffron}`, outlineOffset: 2 },
          }}
        >
          {placing ? <CircularProgress size={22} sx={{ color: "inherit" }} /> : null}
          {placing ? "Placing…" : "Place order"}
          {!placing && preview.totals && cart.lines.length ? (
            <Box component="span" sx={{ opacity: 0.85, fontWeight: 700 }}>
              · {taka(preview.totals.total)}
            </Box>
          ) : null}
        </ButtonBase>
      </Box>
    </Box>
  );
}
