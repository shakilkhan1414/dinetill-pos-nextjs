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
import Divider from "@mui/material/Divider";
import IconButton from "@mui/material/IconButton";
import ListItemIcon from "@mui/material/ListItemIcon";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Typography from "@mui/material/Typography";
import { ArrowLeft, Ban, Banknote, Check, ChefHat, MapPin, MoreVertical, NotebookPen, PackagePlus, Pencil, Phone, Plus, ReceiptText, Send, Trash2 } from "lucide-react";
import Badge from "@/components/ui/Badge";
import type { OrderLineView, OrderView } from "@/server/pos/orders";
import { isBackwardStatus, OPEN_ORDER_STATUSES, type OpenOrderStatus } from "@/server/pos/schemas";
import { TONES, ui } from "@/theme/tokens";
import { LineRow, PanelButton, QtyStepper, TotalsBlock } from "./CartLines";
import { previewTotals, taka, type Cart, type CartAction, type CartLine } from "./cart-store";
import { elapsed, itemsLabel, orderTitle, orderTypeLabel, STATUS_META } from "./order-ui";
import type { PanelBusy, PosSettings } from "./use-till";
import { showSendToKitchen } from "./use-printing";

type Props = {
  order: OrderView;
  draft: Cart;
  draftDispatch: Dispatch<CartAction>;
  settings: PosSettings;
  campaignOff: (productId: number, unitPrice: string) => string;
  canModify: boolean;
  canCancel: boolean;
  busy: PanelBusy;
  now: number;
  onBack: () => void;
  /** Go to the menu to add items. */
  onBrowse: () => void;
  onAddItems: () => void;
  onDetails: () => void;
  onEditLine: (line: CartLine) => void;
  onSetStatus: (status: OpenOrderStatus) => void;
  onSetQuantity: (item: OrderLineView, quantity: number) => void;
  onRemoveItem: (item: OrderLineView) => void;
  onCancel: () => Promise<boolean>;
  onBillPreview: (order: OrderView) => void;
  onTakePayment: (order: OrderView) => void;
  /** Kitchen tickets are on (printer status). */
  kitchenTickets: boolean;
  /** Sends the items never sent to the kitchen. */
  onSendKitchen: (order: OrderView) => void;
  onReprintKitchen: (order: OrderView) => void;
  kitchenPrinting: boolean;
};

function CancelDialog({ open, title, busy, onClose, onConfirm }: { open: boolean; title: string; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Cancel this order?</DialogTitle>
      <DialogContent>
        <Typography sx={{ color: ui.muted }}>{title} leaves the open list and its counted items go back into stock. This can’t be undone.</Typography>
      </DialogContent>
      <DialogActions>
        <Button autoFocus onClick={onClose} disabled={busy}>
          Keep order
        </Button>
        <Button variant="contained" color="error" disabled={busy} onClick={onConfirm} startIcon={busy ? <CircularProgress size={16} sx={{ color: "inherit" }} /> : <Ban size={16} />}>
          Cancel order
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** New → Preparing → Ready → Served; steps behind the current one are done and can't be gone back to. */
function StatusSteps({ status, busy, onSet }: { status: string; busy: boolean; onSet: (s: OpenOrderStatus) => void }) {
  return (
    <Box role="group" aria-label="Order status" sx={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "3px", p: "3px", borderRadius: "11px", bgcolor: ui.sunken }}>
      {OPEN_ORDER_STATUSES.map((s) => {
        const active = status === s;
        const past = isBackwardStatus(status, s);
        const tone = TONES[STATUS_META[s].tone];
        return (
          <ButtonBase
            key={s}
            aria-pressed={active}
            disabled={busy || past}
            onClick={() => !active && onSet(s)}
            sx={{
              gap: 0.5,
              minHeight: 36,
              "@media (pointer: coarse)": { minHeight: 44 },
              borderRadius: "9px",
              fontSize: 13,
              fontWeight: active ? 700 : 600,
              color: active ? tone.fg : ui.muted,
              bgcolor: active ? (s === "PENDING" ? ui.surface : tone.bg) : "transparent",
              boxShadow: active ? ui.shadowSm : "none",
              "&:hover": { color: ui.text },
              "&:focus-visible": { outline: `2px solid ${ui.primary}`, outlineOffset: 1 },
              "&.Mui-disabled": { opacity: past ? 0.7 : 1 },
            }}
          >
            {past ? <Check size={13} aria-hidden /> : null}
            {STATUS_META[s].label}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

function Fact({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <Box sx={{ display: "flex", gap: 1, fontSize: 13.5, color: ui.muted, lineHeight: 1.45, "& svg": { flexShrink: 0, mt: "2px" } }}>
      {icon}
      <Box component="span" sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
        {children}
      </Box>
    </Box>
  );
}

/** A placed, unpaid order: its lines and status, more items, details, bill and payment. */
export default function OrderPanel(props: Props) {
  const { order, draft, draftDispatch, settings, busy, now } = props;
  const [cancelOpen, setCancelOpen] = useState(false);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const idle = busy === null;
  const draftPreview = previewTotals(draft.lines, settings.pricing, undefined, order.orderType, props.campaignOff);
  const draftCount = draft.lines.reduce((n, l) => n + l.quantity, 0);
  const sentToKitchen = order.items.some((i) => i.kitchenSentAt != null);
  const canSendKitchen = showSendToKitchen(props.kitchenTickets, order.items, draft.lines.length === 0);
  const taxRate = Number(order.taxRate) > 0 ? order.taxRate : settings.pricing.taxEnabled ? settings.pricing.taxRate : null;
  const pick = (run: () => void) => () => {
    setMenu(null);
    run();
  };

  return (
    <Box sx={{ display: "flex", flexDirection: "column", minHeight: 0, flex: 1 }}>
      <Box sx={{ px: 2, pt: 1.75, display: "grid", gap: 1.25 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, ml: -1, mr: -1 }}>
          <IconButton aria-label="Close and start a new order" onClick={props.onBack}>
            <ArrowLeft size={20} />
          </IconButton>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography component="h2" noWrap sx={{ fontSize: 18, fontWeight: 700, letterSpacing: "-0.015em", lineHeight: 1.25 }}>
              {orderTitle(order)}
            </Typography>
            <Typography noWrap sx={{ fontSize: 13, color: ui.muted }}>
              {order.invoiceNo} · {orderTypeLabel(order.orderType)} · {elapsed(order.createdAt, now)}
            </Typography>
          </Box>
          <IconButton aria-label="Change table, customer or note" onClick={props.onDetails} disabled={!idle}>
            <Pencil size={18} />
          </IconButton>
          <IconButton aria-label="More actions" aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(e.currentTarget)}>
            <MoreVertical size={19} />
          </IconButton>
          <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)}>
            <MenuItem onClick={pick(() => props.onBillPreview(order))}>
              <ListItemIcon>
                <ReceiptText size={18} />
              </ListItemIcon>
              View bill
            </MenuItem>
            {props.kitchenTickets && sentToKitchen ? (
              <MenuItem disabled={props.kitchenPrinting} onClick={pick(() => props.onReprintKitchen(order))}>
                <ListItemIcon>
                  <ChefHat size={18} />
                </ListItemIcon>
                Reprint kitchen ticket
              </MenuItem>
            ) : null}
            {props.canCancel ? <Divider /> : null}
            {props.canCancel ? (
              <MenuItem disabled={!idle} onClick={pick(() => setCancelOpen(true))} sx={{ color: ui.bad, "& .MuiListItemIcon-root": { color: "inherit" } }}>
                <ListItemIcon>
                  <Ban size={18} />
                </ListItemIcon>
                Cancel order
              </MenuItem>
            ) : null}
          </Menu>
        </Box>
        <StatusSteps status={order.status} busy={!idle} onSet={props.onSetStatus} />
        {order.customerPhone || order.deliveryAddress || order.note || (order.customerName && order.tableNo) ? (
          <Box sx={{ display: "grid", gap: 0.5 }}>
            {order.customerPhone || (order.customerName && order.tableNo) ? (
              <Fact icon={<Phone size={14} />}>{[order.customerName, order.customerPhone].filter(Boolean).join(" · ")}</Fact>
            ) : null}
            {order.deliveryAddress ? <Fact icon={<MapPin size={14} />}>{order.deliveryAddress}</Fact> : null}
            {order.note ? <Fact icon={<NotebookPen size={14} />}>{order.note}</Fact> : null}
          </Box>
        ) : null}
      </Box>

      <Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: 2, mt: 0.5 }}>
        <Box component="ul" sx={{ m: 0, p: 0 }}>
          {order.items.map((it) => {
            const label = `${it.productName} ${it.variantName}`;
            const removable = props.canModify && order.items.length > 1;
            return (
              <LineRow
                key={it.id}
                name={it.productName}
                variant={it.variantName}
                modifiers={it.modifiers}
                note={it.note}
                discount={(Number(it.itemDiscountAmount) + Number(it.campaignDiscountAmount)).toFixed(2)}
                total={it.lineTotal}
                status={it.kitchenDoneAt ? <Badge tone="good">Ready</Badge> : null}
              >
                {busy === `item:${it.id}` ? (
                  <Box sx={{ width: 94, height: 34, display: "grid", placeItems: "center" }}>
                    <CircularProgress size={20} aria-label="Saving" />
                  </Box>
                ) : (
                  <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                    {removable && it.quantity > 1 ? (
                      <IconButton size="small" aria-label={`Remove ${label}`} disabled={!idle} onClick={() => props.onRemoveItem(it)} sx={{ color: ui.muted }}>
                        <Trash2 size={15} />
                      </IconButton>
                    ) : null}
                    <QtyStepper
                      label={label}
                      quantity={it.quantity}
                      onInc={idle ? () => props.onSetQuantity(it, it.quantity + 1) : undefined}
                      onDec={props.canModify && idle && it.quantity > 1 ? () => props.onSetQuantity(it, it.quantity - 1) : undefined}
                      onRemove={removable && idle ? () => props.onRemoveItem(it) : undefined}
                    />
                  </Box>
                )}
              </LineRow>
            );
          })}
        </Box>

        {draft.lines.length > 0 ? (
          <Box sx={{ my: 1.5, px: 1.5, borderRadius: "12px", bgcolor: ui.accentSoft }}>
            <Typography sx={{ pt: 1.25, fontSize: 13.5, fontWeight: 700, color: ui.accentInk }}>Not sent yet</Typography>
            <Box component="ul" sx={{ m: 0, p: 0 }}>
              {draft.lines.map((l, i) => (
                <LineRow
                  key={l.key}
                  name={l.productName}
                  variant={l.variantName}
                  modifiers={l.modifiers}
                  note={l.note}
                  discount={draftPreview.totals?.lines[i]?.campaignDiscount ?? "0.00"}
                  total={draftPreview.totals?.lines[i]?.lineTotal ?? null}
                  onEdit={idle ? () => props.onEditLine(l) : undefined}
                >
                  <QtyStepper
                    label={`${l.productName} ${l.variantName}`}
                    quantity={l.quantity}
                    onDec={idle ? () => draftDispatch({ type: "decrement", key: l.key }) : undefined}
                    onRemove={idle ? () => draftDispatch({ type: "remove", key: l.key }) : undefined}
                    onInc={idle ? () => draftDispatch({ type: "increment", key: l.key }) : undefined}
                  />
                </LineRow>
              ))}
            </Box>
          </Box>
        ) : (
          <Button size="small" onClick={props.onBrowse} startIcon={<Plus size={16} />} sx={{ my: 1, ml: -1 }}>
            Add items
          </Button>
        )}
      </Box>

      <Box sx={{ px: 2, pt: 1.25, pb: 2, borderTop: `1px solid ${ui.line}`, flexShrink: 0, display: "grid", gap: 1.25 }}>
        <TotalsBlock
          totals={{ ...order, grossTotal: order.subtotal }}
          taxRate={taxRate}
          taxInclusive={settings.pricing.taxInclusive}
          error={draft.lines.length ? draftPreview.error : null}
        />
        {draft.lines.length > 0 ? (
          <PanelButton variant="contained" onClick={props.onAddItems} disabled={!idle || draftPreview.error !== null} loading={busy === "add"} startIcon={<PackagePlus size={18} />}>
            {busy === "add" ? "Adding…" : `Add ${itemsLabel(draftCount)}${draftPreview.totals ? ` · ${taka(draftPreview.totals.subtotal)}` : ""}`}
          </PanelButton>
        ) : (
          <Box sx={{ display: "grid", gridTemplateColumns: canSendKitchen ? "minmax(0, 1fr) minmax(0, 1.45fr)" : "1fr", gap: 1 }}>
            {canSendKitchen ? (
              <PanelButton variant="outlined" onClick={() => props.onSendKitchen(order)} disabled={!idle || props.kitchenPrinting} loading={props.kitchenPrinting} startIcon={<Send size={17} />} aria-label="Send to kitchen">
                Kitchen
              </PanelButton>
            ) : null}
            <PanelButton variant="contained" onClick={() => props.onTakePayment(order)} disabled={!idle} startIcon={<Banknote size={19} />} title="F9">
              Take payment
            </PanelButton>
          </Box>
        )}
      </Box>

      <CancelDialog
        open={cancelOpen}
        title={orderTitle(order)}
        busy={busy === "cancel"}
        onClose={() => setCancelOpen(false)}
        onConfirm={async () => {
          if (await props.onCancel()) setCancelOpen(false);
        }}
      />
    </Box>
  );
}
