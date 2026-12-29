"use client";

import { useEffect, useState, type Dispatch } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import InputAdornment from "@mui/material/InputAdornment";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { Armchair, Banknote, BadgePercent, MapPin, NotebookPen, Send, ShoppingBasket, Trash2, UserRound } from "lucide-react";
import EmptyState from "@/components/ui/EmptyState";
import Segmented from "@/components/ui/Segmented";
import { discountPercent, type PricingSettings } from "@/server/pos/pricing";
import { tabular, ui } from "@/theme/tokens";
import { LineRow, PanelButton, QtyStepper, TotalsBlock } from "./CartLines";
import { cartDiscount, detailsMissing, previewTotals, taka, type Cart, type CartAction, type CartLine } from "./cart-store";
import { TYPE_OPTIONS } from "./DetailsDialog";
import { itemsLabel } from "./order-ui";
import type { Placing } from "./use-till";

const CLEAR_CONFIRM_MS = 4000;

/** Who or where: shows what is set, or what to add. */
function Detail({ icon, label, value, missing, disabled, onClick }: { icon: React.ReactNode; label: string; value: string; missing?: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <ButtonBase
      onClick={onClick}
      disabled={disabled}
      aria-label={value ? `${label}: ${value}` : `Add ${label.toLowerCase()}`}
      sx={{
        flex: 1,
        minWidth: 0,
        justifyContent: "flex-start",
        gap: 1,
        px: 1.25,
        minHeight: 42,
        "@media (pointer: coarse)": { minHeight: 46 },
        borderRadius: "11px",
        border: `1px ${value || missing ? "solid" : "dashed"} ${missing ? ui.accent : value ? ui.line : ui.lineStrong}`,
        color: value ? ui.text : missing ? ui.accentInk : ui.muted,
        bgcolor: missing ? ui.accentSoft : "transparent",
        fontSize: 14,
        fontWeight: value ? 600 : 550,
        "& svg": { flexShrink: 0 },
        "&:hover": { bgcolor: ui.hover },
        "&:focus-visible": { outline: `2px solid ${ui.primary}`, outlineOffset: 1 },
      }}
    >
      {icon}
      <Box component="span" sx={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {value || label}
      </Box>
    </ButtonBase>
  );
}

type Props = {
  cart: Cart;
  dispatch: Dispatch<CartAction>;
  pricing: PricingSettings;
  canDiscount: boolean;
  campaignOff: (productId: number, unitPrice: string) => string;
  /** The cashier's own max discount in % (e.g. "5.00"); a bigger discount cannot be sent from the cart. */
  discountLimit: string;
  placing: Placing;
  onSend: () => void;
  onCharge: () => void;
  onClear: () => void;
  onDetails: () => void;
  onEditLine: (line: CartLine) => void;
};

/** The order being taken: who it is for, its lines and totals, then "Send" (pay later) or "Charge" (pay now). */
export default function CartPanel({ cart, dispatch, pricing, canDiscount, campaignOff, discountLimit, placing, onSend, onCharge, onClear, onDetails, onEditLine }: Props) {
  const locked = placing !== null;
  // "Clear" is two-step: the first tap arms it, a second tap within a few seconds clears.
  const [confirmClear, setConfirmClear] = useState(false);
  useEffect(() => {
    if (!confirmClear) return;
    const t = window.setTimeout(() => setConfirmClear(false), CLEAR_CONFIRM_MS);
    return () => window.clearTimeout(t);
  }, [confirmClear]);
  const [discountOpen, setDiscountOpen] = useState(false);

  const preview = previewTotals(cart.lines, pricing, cartDiscount(cart), cart.orderType, campaignOff);
  const overLimit = canDiscount && preview.totals !== null && Number(discountPercent(preview.totals)) > Number(discountLimit) + 0.01;
  const count = cart.lines.reduce((n, l) => n + l.quantity, 0);
  const missing = detailsMissing(cart);
  const blocked = locked || count === 0 || preview.error !== null || overLimit;
  const showDiscount = canDiscount && count > 0 && (discountOpen || cart.discountValue !== "");

  return (
    <Box sx={{ display: "flex", flexDirection: "column", minHeight: 0, flex: 1 }}>
      <Box sx={{ px: 2, pt: 1.75, display: "grid", gap: 1.25 }}>
        <Box sx={{ display: "flex", alignItems: "center", minHeight: 40, gap: 1 }}>
          <Typography component="h2" sx={{ flex: 1, fontSize: 18, fontWeight: 700, letterSpacing: "-0.015em" }}>
            New order
            {count > 0 ? (
              <Box component="span" sx={{ ml: 1, fontSize: 14, fontWeight: 500, letterSpacing: 0, color: ui.muted }}>
                {itemsLabel(count)}
              </Box>
            ) : null}
          </Typography>
          {count > 0 ? (
            confirmClear ? (
              <Button
                size="small"
                variant="contained"
                color="error"
                disabled={locked}
                onClick={() => {
                  setConfirmClear(false);
                  onClear();
                }}
              >
                Tap again to clear
              </Button>
            ) : (
              <Button size="small" color="inherit" disabled={locked} onClick={() => setConfirmClear(true)} startIcon={<Trash2 size={15} />} sx={{ color: ui.muted }}>
                Clear
              </Button>
            )
          ) : null}
        </Box>
        <Segmented fullWidth ariaLabel="Order type" value={cart.orderType} options={TYPE_OPTIONS} disabled={locked} onChange={(orderType) => dispatch({ type: "setMeta", patch: { orderType } })} />
        <Box sx={{ display: "flex", gap: 1 }}>
          {cart.orderType === "DINE_IN" ? <Detail icon={<Armchair size={16} />} label="Table" value={cart.tableNo ? `Table ${cart.tableNo}` : ""} disabled={locked} onClick={onDetails} /> : null}
          {cart.orderType === "DELIVERY" ? (
            <Detail icon={<MapPin size={16} />} label="Address" value={cart.deliveryAddress} missing={!cart.deliveryAddress.trim()} disabled={locked} onClick={onDetails} />
          ) : null}
          <Detail
            icon={<UserRound size={16} />}
            label="Customer"
            value={cart.customerName || cart.customerPhone}
            missing={cart.orderType === "DELIVERY" && !cart.customerPhone.trim()}
            disabled={locked}
            onClick={onDetails}
          />
        </Box>
        {cart.note ? (
          <Box sx={{ display: "flex" }}>
            <Detail icon={<NotebookPen size={16} />} label="Note" value={cart.note} disabled={locked} onClick={onDetails} />
          </Box>
        ) : null}
      </Box>

      <Box component={count ? "ul" : "div"} sx={{ flex: 1, minHeight: 0, overflowY: "auto", m: 0, mt: 0.5, px: 2, py: 0 }}>
        {count === 0 ? (
          <EmptyState compact icon={<ShoppingBasket size={24} />} title="Nothing added yet" hint="Tap items on the menu to start this order." />
        ) : (
          cart.lines.map((l, i) => {
            const t = preview.totals?.lines[i];
            const label = `${l.productName} ${l.variantName}`;
            return (
              <LineRow
                key={l.key}
                name={l.productName}
                variant={l.variantName}
                modifiers={l.modifiers}
                note={l.note}
                discount={t ? (Number(t.itemDiscount) + Number(t.campaignDiscount ?? 0)).toFixed(2) : "0.00"}
                total={t?.lineTotal ?? null}
                onEdit={locked ? undefined : () => onEditLine(l)}
              >
                <QtyStepper
                  label={label}
                  quantity={l.quantity}
                  onDec={locked ? undefined : () => dispatch({ type: "decrement", key: l.key })}
                  onRemove={locked ? undefined : () => dispatch({ type: "remove", key: l.key })}
                  onInc={locked ? undefined : () => dispatch({ type: "increment", key: l.key })}
                />
              </LineRow>
            );
          })
        )}
      </Box>

      <Box sx={{ px: 2, pt: 1.25, pb: 2, borderTop: `1px solid ${ui.line}`, flexShrink: 0, display: "grid", gap: 1.25 }}>
        {showDiscount ? (
          <Box>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
              <Segmented
                ariaLabel="Discount type"
                value={cart.discountType}
                disabled={locked}
                options={[
                  { value: "PERCENT", label: "%", ariaLabel: "Percent" },
                  { value: "FIXED", label: "৳", ariaLabel: "Amount" },
                ]}
                onChange={(discountType) => dispatch({ type: "setMeta", patch: { discountType } })}
              />
              <TextField
                autoFocus={discountOpen && cart.discountValue === ""}
                placeholder="Discount"
                value={cart.discountValue}
                disabled={locked}
                error={overLimit}
                onChange={(e) => dispatch({ type: "setMeta", patch: { discountValue: e.target.value.replace(/[^\d.]/g, "") } })}
                slotProps={{
                  htmlInput: { inputMode: "decimal", maxLength: 10, "aria-label": "Discount" },
                  input: { endAdornment: <InputAdornment position="end">{cart.discountType === "PERCENT" ? "%" : "৳"}</InputAdornment> },
                }}
                sx={{ flex: 1, minWidth: 0 }}
              />
              <Button
                size="small"
                color="inherit"
                disabled={locked}
                sx={{ color: ui.muted }}
                onClick={() => {
                  setDiscountOpen(false);
                  dispatch({ type: "setMeta", patch: { discountValue: "" } });
                }}
              >
                Remove
              </Button>
            </Box>
          </Box>
        ) : null}
        {overLimit ? (
          <Typography role="alert" sx={{ fontSize: 14, color: ui.bad, fontWeight: 600 }}>
            Your discount limit is {Number(Number(discountLimit).toFixed(2))}%.
          </Typography>
        ) : null}
        {canDiscount && count > 0 && !showDiscount ? (
          <Button size="small" onClick={() => setDiscountOpen(true)} disabled={locked} startIcon={<BadgePercent size={16} />} sx={{ justifySelf: "start", ml: -1 }}>
            Add discount
          </Button>
        ) : null}
        <TotalsBlock
          totals={count ? preview.totals : null}
          taxRate={pricing.taxEnabled ? pricing.taxRate : null}
          taxInclusive={pricing.taxInclusive}
          serviceRate={pricing.serviceChargeRate}
          error={preview.error}
        />
        {missing && count > 0 ? (
          <PanelButton variant="contained" color="secondary" onClick={onDetails} disabled={locked} startIcon={<MapPin size={18} />}>
            {missing}
          </PanelButton>
        ) : (
          <Box sx={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.45fr)", gap: 1 }}>
            <PanelButton variant="outlined" onClick={onSend} disabled={blocked} loading={placing === "send"} startIcon={<Send size={17} />} title="Send the order, pay later (F8)">
              Send
            </PanelButton>
            <PanelButton variant="contained" onClick={onCharge} disabled={blocked} loading={placing === "charge"} startIcon={<Banknote size={19} />} title="Take payment now (F9)" sx={tabular}>
              Charge{count && preview.totals ? ` ${taka(preview.totals.total)}` : ""}
            </PanelButton>
          </Box>
        )}
      </Box>
    </Box>
  );
}
