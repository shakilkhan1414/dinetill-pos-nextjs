"use client";

import { useState, type FormEvent } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import Dialog from "@mui/material/Dialog";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { Check, X } from "lucide-react";
import type { MenuModifierGroup } from "@/server/pos/modifiers";
import { chosenModifiers, modifierError, priceWithModifiers } from "@/server/pos/modifiers";
import { tabular, ui } from "@/theme/tokens";
import { QtyStepper } from "./CartLines";
import { MAX_QTY, taka, type CartLine } from "./cart-store";
import { LOW_AT, type PosProduct } from "./product";
import type { ItemChoice } from "./use-till";

/** What the sheet is open for: a new item, or a line of the cart being changed. */
export type SheetTarget = { product: PosProduct; line?: CartLine };

type Props = {
  target: SheetTarget | null;
  canDiscount: boolean;
  /** Campaign discount of one unit at this price. */
  campaignOff: (productId: number, unitPrice: string) => string;
  onClose: () => void;
  onSave: (target: SheetTarget, choice: ItemChoice) => void;
};

function groupHint(g: MenuModifierGroup): string {
  const min = Math.min(g.minSelect, g.options.length);
  if (min > 0) return min === g.maxSelect ? `Choose ${min}` : `Choose ${min} to ${g.maxSelect}`;
  return g.maxSelect === 1 ? "Optional" : `Optional, up to ${g.maxSelect}`;
}

function Option({ on, role, disabled, label, detail, price, onClick }: { on: boolean; role: "radio" | "checkbox"; disabled?: boolean; label: string; detail?: string; price?: string; onClick: () => void }) {
  return (
    <ButtonBase
      type="button"
      role={role}
      aria-checked={on}
      disabled={disabled}
      onClick={onClick}
      sx={{
        justifyContent: "flex-start",
        textAlign: "left",
        gap: 1.25,
        px: 1.5,
        py: 1,
        minHeight: 52,
        borderRadius: "12px",
        border: `1px solid ${on ? ui.primary : ui.line}`,
        boxShadow: on ? `inset 0 0 0 1px ${ui.primary}` : "none",
        bgcolor: on ? ui.primarySoft : ui.surface,
        "&:hover": { borderColor: ui.primary },
        "&:focus-visible": { outline: `2px solid ${ui.primary}`, outlineOffset: 2 },
        "&.Mui-disabled": { opacity: 0.5 },
      }}
    >
      <Box aria-hidden sx={{ width: 20, height: 20, flexShrink: 0, borderRadius: role === "radio" ? "50%" : "6px", display: "grid", placeItems: "center", border: `2px solid ${on ? ui.primary : ui.lineStrong}`, bgcolor: on ? ui.primary : "transparent", color: ui.onPrimary }}>
        {on ? <Check size={13} strokeWidth={3.5} /> : null}
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography component="span" sx={{ display: "block", fontSize: 14.5, fontWeight: 600, lineHeight: 1.3 }}>
          {label}
        </Typography>
        {detail ? (
          <Typography component="span" sx={{ display: "block", fontSize: 12.5, color: ui.muted }}>
            {detail}
          </Typography>
        ) : null}
      </Box>
      {price ? (
        <Typography component="span" sx={{ fontSize: 14, fontWeight: 650, ...tabular }}>
          {price}
        </Typography>
      ) : null}
    </ButtonBase>
  );
}

const optionGrid = { display: "grid", gap: 1, gridTemplateColumns: "repeat(auto-fill, minmax(min(210px, 100%), 1fr))" } as const;

function Heading({ children, hint, missing }: { children: string; hint?: string; missing?: boolean }) {
  return (
    <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 1, mb: 1 }}>
      <Typography component="h3" sx={{ fontSize: 15, fontWeight: 700 }}>
        {children}
      </Typography>
      {hint ? <Typography sx={{ fontSize: 13, fontWeight: missing ? 650 : 500, color: missing ? ui.accentInk : ui.muted }}>{hint}</Typography> : null}
    </Box>
  );
}

function Sheet({ target, canDiscount, campaignOff, onClose, onSave }: Props & { target: SheetTarget }) {
  const { product, line } = target;
  const known = new Set(product.modifierGroups.flatMap((g) => g.options.map((o) => o.id)));
  const [variantId, setVariantId] = useState(() => {
    if (line && product.variants.some((v) => v.id === line.variantId)) return line.variantId;
    return (product.variants.find((v) => v.stock === null || v.stock > 0) ?? product.variants[0]).id;
  });
  const [chosen, setChosen] = useState<number[]>(() => (line?.modifierIds ?? []).filter((id) => known.has(id)));
  const [note, setNote] = useState(line?.note ?? "");
  const [quantity, setQuantity] = useState(line?.quantity ?? 1);
  const [itemDiscount, setItemDiscount] = useState(line?.itemDiscount ?? "");

  const variant = product.variants.find((v) => v.id === variantId)!;
  const unit = priceWithModifiers(variant.price, chosenModifiers(product.modifierGroups, chosen));
  const off = Number(campaignOff(product.id, unit));
  const gross = (Number(unit) - off) * quantity;
  const discount = Number(itemDiscount || 0);
  const discountError = discount > gross ? "More than the item costs" : null;
  const missing = modifierError(product.modifierGroups, chosen);
  const max = Math.min(MAX_QTY, variant.stock ?? MAX_QTY);

  function toggle(g: MenuModifierGroup, id: number) {
    setChosen((ids) => {
      if (ids.includes(id)) return ids.filter((x) => x !== id);
      const inGroup = new Set(g.options.map((o) => o.id));
      // One-of-a-group swaps; a full group ignores the tap (its options are disabled).
      if (g.maxSelect === 1) return [...ids.filter((x) => !inGroup.has(x)), id];
      return ids.filter((x) => inGroup.has(x)).length >= g.maxSelect ? ids : [...ids, id];
    });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (missing || discountError || quantity > max) return;
    onSave(target, { variantId, modifierIds: chosen, note: note.trim(), quantity, itemDiscount: discount > 0 ? itemDiscount : "" });
  }

  return (
    <Box component="form" onSubmit={submit} noValidate sx={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, pl: { xs: 2, sm: 3 }, pr: 1.5, pt: 2, pb: 1.5 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography id="item-sheet-title" component="h2" sx={{ fontSize: 20, fontWeight: 700, letterSpacing: "-0.015em", lineHeight: 1.25 }}>
            {product.name}
          </Typography>
          {product.prepNote ? <Typography sx={{ fontSize: 13.5, color: ui.muted }}>{product.prepNote}</Typography> : null}
        </Box>
        <IconButton aria-label="Close" onClick={onClose}>
          <X size={20} />
        </IconButton>
      </Box>

      <Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: { xs: 2, sm: 3 }, pb: 2.5, display: "grid", gap: 2.5, alignContent: "start" }}>
        {product.variants.length > 1 ? (
          <Box role="radiogroup" aria-label="Size">
            <Heading>Size</Heading>
            <Box sx={optionGrid}>
              {product.variants.map((v) => (
                <Option
                  key={v.id}
                  role="radio"
                  on={v.id === variantId}
                  disabled={v.stock !== null && v.stock <= 0}
                  label={v.name}
                  detail={v.stock === null ? undefined : v.stock <= 0 ? "Sold out" : v.stock <= LOW_AT ? `${v.stock} left` : undefined}
                  price={taka(v.salePrice ?? v.price)}
                  onClick={() => setVariantId(v.id)}
                />
              ))}
            </Box>
          </Box>
        ) : null}

        {product.modifierGroups.map((g) => {
          const count = g.options.filter((o) => chosen.includes(o.id)).length;
          const full = g.maxSelect > 1 && count >= g.maxSelect;
          const need = Math.min(g.minSelect, g.options.length);
          return (
            <Box key={g.id} role="group" aria-label={g.name}>
              <Heading hint={groupHint(g)} missing={count < need}>
                {g.name}
              </Heading>
              <Box sx={optionGrid}>
                {g.options.map((o) => {
                  const on = chosen.includes(o.id);
                  return (
                    <Option
                      key={o.id}
                      role={g.maxSelect === 1 && need === 1 ? "radio" : "checkbox"}
                      on={on}
                      disabled={full && !on}
                      label={o.name}
                      price={Number(o.price) > 0 ? `+${taka(o.price)}` : undefined}
                      onClick={() => toggle(g, o.id)}
                    />
                  );
                })}
              </Box>
            </Box>
          );
        })}

        <TextField
          label="Note for the kitchen"
          placeholder="e.g. well done, cut in half"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          fullWidth
          slotProps={{ htmlInput: { maxLength: 200 } }}
        />
        {canDiscount ? (
          <TextField
            label="Discount on this item"
            value={itemDiscount}
            onChange={(e) => setItemDiscount(e.target.value.replace(/[^\d.]/g, ""))}
            error={!!discountError}
            helperText={discountError ?? "For the whole line; leave empty for none"}
            slotProps={{ htmlInput: { inputMode: "decimal", maxLength: 10 }, input: { startAdornment: <InputAdornment position="start">৳</InputAdornment> } }}
          />
        ) : null}
      </Box>

      <Box sx={{ px: { xs: 2, sm: 3 }, py: 2, borderTop: `1px solid ${ui.line}`, display: "flex", alignItems: "center", gap: 2 }}>
        <QtyStepper label={product.name} quantity={quantity} size="lg" max={max} onDec={quantity > 1 ? () => setQuantity(quantity - 1) : undefined} onInc={() => setQuantity(quantity + 1)} />
        <Button type="submit" variant="contained" size="large" disabled={!!missing || !!discountError || quantity > max} sx={{ flex: 1, ...tabular }}>
          {missing ?? (quantity > max ? `Only ${max} left` : `${line ? "Update" : "Add"} · ${taka(Math.max(0, gross - discount).toFixed(2))}`)}
        </Button>
      </Box>
    </Box>
  );
}

/** Size, add-ons, kitchen note, quantity and discount of one item. */
export default function ItemSheet(props: Props) {
  const { target, onClose } = props;
  // Keep showing the last item while the dialog fades out.
  const [last, setLast] = useState(target);
  if (target && target !== last) setLast(target);
  const shown = target ?? last;
  return (
    <Dialog open={target !== null} onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="item-sheet-title">
      {shown ? <Sheet key={`${shown.product.id}:${shown.line?.key ?? "new"}`} {...props} target={shown} /> : null}
    </Dialog>
  );
}
