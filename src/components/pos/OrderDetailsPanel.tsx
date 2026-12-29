"use client";

import { useState, type Dispatch } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, Ban, Banknote, ChefHat, PackagePlus, ReceiptText, Send, Trash2 } from "lucide-react";
import type { OrderLineView, OrderView } from "@/server/pos/orders";
import { isBackwardStatus, OPEN_ORDER_STATUSES, type OpenOrderStatus } from "@/server/pos/schemas";
import { brand } from "@/theme/theme";
import { CartLineRow, QtyStepper, TotalsBlock } from "./Cart";
import { previewTotals, taka, type Cart, type CartAction } from "./cart-store";
import { elapsed, orderTitle, STATUS_META, StatusChip } from "./OpenOrders";
import type { PosSettings } from "./PosApp";
import { showSendToKitchen } from "./use-printing";

export type PanelBusy = "add" | "status" | "cancel" | `item:${number}` | null;

type Props = {
  order: OrderView;
  draft: Cart;
  draftDispatch: Dispatch<CartAction>;
  settings: PosSettings;
  canDiscount: boolean;
  campaignOff: (productId: number, unitPrice: string) => string;
  canModify: boolean;
  canCancel: boolean;
  busy: PanelBusy;
  now: number;
  onBack: () => void;
  onAddItems: () => void;
  onSetStatus: (status: OpenOrderStatus) => void;
  onSetQuantity: (item: OrderLineView, quantity: number) => void;
  onRemoveItem: (item: OrderLineView) => void;
  onCancel: () => Promise<boolean>;
  /** Bill preview dialog (Task 5); the button is disabled until attached. */
  onBillPreview?: (order: OrderView) => void;
  /** Payment dialog (Task 5, also `F9`); the button is disabled until attached. */
  onTakePayment?: (order: OrderView) => void;
  /** Kitchen tickets are on (printer status). */
  kitchenTickets?: boolean;
  /** Sends the items never sent to the kitchen (a normal KITCHEN job). */
  onSendKitchen?: (order: OrderView) => void;
  /** Re-prints the kitchen ticket of the items already sent; omitted when kitchen tickets are off. */
  onReprintKitchen?: (order: OrderView) => void;
  kitchenPrinting?: boolean;
};

function CancelDialog({
  open,
  busy,
  onClose,
  onConfirm,
}: {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={busy ? undefined : onClose}
      maxWidth="xs"
      fullWidth
      slotProps={{ paper: { sx: { borderRadius: "20px" } } }}
    >
      <DialogTitle sx={{ fontFamily: "var(--font-display), Georgia, serif", fontSize: 24 }}>Cancel this order?</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          The order is removed from the open list.
        </Typography>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
        <Button onClick={onClose} disabled={busy} sx={{ minHeight: 44 }}>
          Keep order
        </Button>
        <Button
          variant="contained"
          color="error"
          disabled={busy}
          onClick={() => onConfirm()}
          startIcon={busy ? <CircularProgress size={16} sx={{ color: "inherit" }} /> : <Ban size={16} />}
          sx={{ minHeight: 44 }}
        >
          Cancel order
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Open-order mode of the right panel: placed lines, status, new items, cancel, bill and payment. */
export default function OrderDetailsPanel(props: Props) {
  const { order, draft, draftDispatch, settings, busy, now } = props;
  const [cancelOpen, setCancelOpen] = useState(false);
  const draftPreview = previewTotals(draft.lines, settings.pricing, undefined, order.orderType, props.campaignOff);
  const draftCount = draft.lines.reduce((n, l) => n + l.quantity, 0);
  const sentToKitchen = order.items.some((i) => i.kitchenSentAt != null);
  const canSendKitchen = !!props.onSendKitchen && showSendToKitchen(props.kitchenTickets ?? false, order.items, draft.lines.length === 0);
  const taxRate = Number(order.taxRate) > 0 ? order.taxRate : settings.pricing.taxEnabled ? settings.pricing.taxRate : null;

  return (
    <Box sx={{ display: "flex", flexDirection: "column", minHeight: 0, flex: 1 }}>
      <Box sx={{ px: 1.5, pt: 1.5, display: "flex", alignItems: "center", gap: 1 }}>
        <IconButton aria-label="Back to new order" onClick={props.onBack} sx={{ width: 44, height: 44 }}>
          <ArrowLeft size={20} />
        </IconButton>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="h5" component="h2" sx={{ fontSize: 23, lineHeight: 1.1 }} noWrap>
            {orderTitle(order)}
          </Typography>
          <Typography variant="body2" sx={{ color: "text.secondary", fontWeight: 600 }} noWrap>
            {order.invoiceNo} · {order.orderType === "TAKEAWAY" ? "Takeaway" : "Dine-in"} · {elapsed(order.createdAt, now)}
          </Typography>
        </Box>
        <StatusChip status={order.status} size="medium" />
      </Box>

      {order.customerName && order.tableNo ? (
        <Typography variant="body2" sx={{ px: 2, pt: 0.5, fontWeight: 600 }}>
          {order.customerName}
        </Typography>
      ) : null}
      {order.note ? (
        <Typography variant="body2" sx={{ px: 2, pt: 0.5, color: "text.secondary" }}>
          “{order.note}”
        </Typography>
      ) : null}

      <Box
        role="group"
        aria-label="Order status"
        sx={{ mx: 2, mt: 1.5, p: 0.5, display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 0.5, bgcolor: brand.cream, borderRadius: "14px" }}
      >
        {OPEN_ORDER_STATUSES.map((s) => {
          const active = order.status === s;
          const backwards = isBackwardStatus(order.status, s);
          return (
            <ButtonBase
              key={s}
              aria-pressed={active}
              disabled={busy !== null || backwards}
              onClick={() => !active && !backwards && props.onSetStatus(s)}
              sx={{
                position: "relative",
                minHeight: 34,
                borderRadius: "10px",
                fontWeight: 700,
                fontSize: 12.5,
                color: active ? STATUS_META[s].fg : "text.secondary",
              }}
            >
              {active ? (
                <Box
                  component={motion.span}
                  layoutId="status-active"
                  transition={{ type: "spring", stiffness: 520, damping: 40 }}
                  sx={{ position: "absolute", inset: 0, borderRadius: "10px", bgcolor: STATUS_META[s].bg, boxShadow: "0 1px 3px rgba(43,37,35,0.12)" }}
                />
              ) : null}
              <Box component="span" sx={{ position: "relative" }}>
                {busy === "status" && !active ? "…" : STATUS_META[s].label}
              </Box>
            </ButtonBase>
          );
        })}
      </Box>

      <Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: 2, mt: 1 }}>
        <Box component="ul" sx={{ m: 0, p: 0 }}>
          {order.items.map((it) => {
            const itemBusy = busy === `item:${it.id}`;
            return (
              <Box component="li" key={it.id} sx={{ listStyle: "none", py: 1.1, borderBottom: 1, borderColor: "divider" }}>
                <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 700, fontSize: 15 }} noWrap title={it.productName}>
                      {it.productName}
                    </Typography>
                    <Typography variant="body2" sx={{ color: "text.secondary", fontWeight: 600 }} noWrap>
                      {it.variantName}
                      {Number(it.itemDiscountAmount) + Number(it.campaignDiscountAmount) > 0
                        ? ` · −${taka((Number(it.itemDiscountAmount) + Number(it.campaignDiscountAmount)).toFixed(2))}`
                        : ""}
                    </Typography>
                  </Box>
                  {itemBusy ? (
                    <Box sx={{ width: 126, display: "grid", placeItems: "center" }}>
                      <CircularProgress size={22} />
                    </Box>
                  ) : (
                    <QtyStepper
                      label={`${it.productName} ${it.variantName}`}
                      quantity={it.quantity}
                      onInc={busy === null ? () => props.onSetQuantity(it, it.quantity + 1) : undefined}
                      onDec={
                        props.canModify && busy === null && it.quantity > 1
                          ? () => props.onSetQuantity(it, it.quantity - 1)
                          : undefined
                      }
                    />
                  )}
                  <Typography sx={{ width: 72, textAlign: "right", fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>
                    {taka(it.lineTotal)}
                  </Typography>
                </Box>
                {props.canModify && order.items.length > 1 ? (
                  <Box sx={{ display: "flex", justifyContent: "flex-end", mt: 0.25 }}>
                    <Button
                      size="small"
                      disabled={busy !== null}
                      onClick={() => props.onRemoveItem(it)}
                      startIcon={<Trash2 size={15} />}
                      sx={{ color: "text.secondary", minHeight: 44, px: 1.5 }}
                    >
                      Remove
                    </Button>
                  </Box>
                ) : null}
              </Box>
            );
          })}
        </Box>

        {draft.lines.length > 0 ? (
          <Box sx={{ mt: 2 }}>
            <Typography variant="overline" sx={{ color: "primary.main" }}>
              Adding to this order
            </Typography>
            <Box component="ul" sx={{ m: 0, p: 0 }}>
              <AnimatePresence initial={false}>
                {draft.lines.map((l, i) => (
                  <CartLineRow
                    key={l.key}
                    line={l}
                    lineTotal={draftPreview.totals?.lines[i]?.lineTotal ?? null}
                    canDiscount={props.canDiscount}
                    dispatch={draftDispatch}
                    disabled={busy !== null}
                  />
                ))}
              </AnimatePresence>
            </Box>
          </Box>
        ) : (
          <Typography variant="body2" sx={{ color: "text.secondary", textAlign: "center", py: 2 }}>
            Tap products to add more items to this order.
          </Typography>
        )}
      </Box>

      <Box sx={{ px: 2, pb: 2, borderTop: 1, borderColor: "divider", bgcolor: "#fff" }}>
        <TotalsBlock
          totals={{ ...order, grossTotal: order.subtotal }}
          taxRate={taxRate}
          taxInclusive={settings.pricing.taxInclusive}
          error={draft.lines.length ? draftPreview.error : null}
        />
        {draft.lines.length > 0 ? (
          <ButtonBase
            component={motion.button}
            nativeButton
            whileTap={{ scale: 0.98 }}
            onClick={props.onAddItems}
            disabled={busy !== null || draftPreview.error !== null}
            sx={{
              mt: 1.5,
              width: "100%",
              minHeight: 60,
              borderRadius: "16px",
              fontSize: 18,
              fontWeight: 800,
              color: "#fff",
              gap: 1.25,
              backgroundImage: `linear-gradient(135deg, ${brand.red} 0%, ${brand.redDark} 100%)`,
              boxShadow: "0 10px 22px rgba(142,44,30,0.28)",
              "&.Mui-disabled": { backgroundImage: "none", bgcolor: brand.creamDeep, color: brand.muted, boxShadow: "none" },
            }}
          >
            {busy === "add" ? <CircularProgress size={22} sx={{ color: "inherit" }} /> : <PackagePlus size={20} />}
            {busy === "add"
              ? "Adding…"
              : `Add to order · ${draftCount} ${draftCount === 1 ? "item" : "items"}${draftPreview.totals ? ` · +${taka(draftPreview.totals.total)}` : ""}`}
          </ButtonBase>
        ) : (
          <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1, mt: 1.5 }}>
            <Tooltip title={props.onBillPreview ? "" : "Bill preview arrives with checkout"}>
              <span>
                <Button
                  fullWidth
                  variant="outlined"
                  disabled={!props.onBillPreview || busy !== null}
                  onClick={() => props.onBillPreview?.(order)}
                  startIcon={<ReceiptText size={16} />}
                  sx={{ minHeight: 46, borderRadius: "14px", fontSize: 14 }}
                >
                  Bill preview
                </Button>
              </span>
            </Tooltip>
            <Tooltip title={props.onTakePayment ? "F9" : "Payment arrives with checkout"}>
              <span>
                <Button
                  fullWidth
                  variant="contained"
                  disabled={!props.onTakePayment || busy !== null}
                  onClick={() => props.onTakePayment?.(order)}
                  startIcon={<Banknote size={18} />}
                  sx={{
                    minHeight: 46,
                    borderRadius: "14px",
                    fontSize: 15,
                    fontWeight: 800,
                    bgcolor: brand.charcoal,
                    "&:hover": { bgcolor: "#1d1917" },
                  }}
                >
                  Take payment
                </Button>
              </span>
            </Tooltip>
          </Box>
        )}
        {canSendKitchen ? (
          <Button
            fullWidth
            size="small"
            variant="contained"
            color="secondary"
            disabled={busy !== null || props.kitchenPrinting}
            onClick={() => props.onSendKitchen?.(order)}
            startIcon={props.kitchenPrinting ? <CircularProgress size={14} sx={{ color: "inherit" }} /> : <Send size={16} />}
            sx={{ mt: 1, minHeight: 44, fontWeight: 800 }}
          >
            {props.kitchenPrinting ? "Sending…" : "Send to kitchen"}
          </Button>
        ) : null}
        {draft.lines.length === 0 && props.onReprintKitchen && sentToKitchen ? (
          <Box sx={{ display: "flex", gap: 1, mt: 1 }}>
            <Button
              fullWidth
              size="small"
              variant="outlined"
              disabled={busy !== null || props.kitchenPrinting}
              onClick={() => props.onReprintKitchen?.(order)}
              startIcon={props.kitchenPrinting ? <CircularProgress size={14} sx={{ color: "inherit" }} /> : <ChefHat size={16} />}
              sx={{ minHeight: 44 }}
            >
              {props.kitchenPrinting ? "Printing…" : "Reprint kitchen ticket"}
            </Button>
          </Box>
        ) : null}
        {props.canCancel ? (
          <Button
            fullWidth
            size="small"
            disabled={busy !== null}
            onClick={() => setCancelOpen(true)}
            startIcon={<Ban size={15} />}
            sx={{ mt: 1, minHeight: 44, color: "text.secondary", "&:hover": { color: "error.main" } }}
          >
            Cancel order
          </Button>
        ) : null}
      </Box>

      <CancelDialog
        open={cancelOpen}
        busy={busy === "cancel"}
        onClose={() => setCancelOpen(false)}
        onConfirm={async () => {
          if (await props.onCancel()) setCancelOpen(false);
        }}
      />
    </Box>
  );
}
