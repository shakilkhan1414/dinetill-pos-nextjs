"use client";

import { useState, type FormEvent } from "react";
import Decimal from "decimal.js";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import InputAdornment from "@mui/material/InputAdornment";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import Segmented from "@/components/ui/Segmented";
import {
  computeTotals,
  discountPercent,
  PricingError,
  type OrderDiscount,
  type PricingLine,
  type PricingOrderType,
  type PricingSettings,
  type Totals,
} from "@/server/pos/pricing";
import { taka } from "./cart-store";
import { discountChanged } from "./payment-form";

export type DiscountChoice = { discount: OrderDiscount };

type Props = {
  open: boolean;
  lines: PricingLine[];
  pricing: PricingSettings;
  orderType: PricingOrderType;
  /** The discount stored on the order (what "unchanged" means). */
  stored: OrderDiscount;
  /** The discount currently chosen in the payment dialog. */
  current: OrderDiscount;
  /** The acting user's own discount limit. */
  myLimit: string;
  onClose: () => void;
  onApply: (choice: DiscountChoice) => void;
};

const TOLERANCE = new Decimal("0.01");

function totalsFor(lines: PricingLine[], d: OrderDiscount, s: PricingSettings, orderType: PricingOrderType): { totals: Totals | null; error: string | null } {
  try {
    return { totals: computeTotals(lines, d, s, orderType), error: null };
  } catch (e) {
    if (e instanceof PricingError) return { totals: null, error: e.message };
    throw e;
  }
}

const pctLabel = (s: string) => `${new Decimal(s).toDecimalPlaces(2).toString()}%`;

function Form({ lines, pricing, orderType, stored, current, myLimit, onClose, onApply }: Omit<Props, "open">) {
  const [type, setType] = useState<"PERCENT" | "FIXED">(current.type === "FIXED" ? "FIXED" : "PERCENT");
  const [value, setValue] = useState(current.type === "NONE" ? "" : new Decimal(current.value).toString());

  const blank = value.trim() === "" || /^0*(\.0*)?$/.test(value.trim());
  const discount: OrderDiscount = blank ? { type: "NONE", value: "0" } : { type, value: value.trim() };
  const { totals, error } = totalsFor(lines, discount, pricing, orderType);
  const percent = totals ? new Decimal(discountPercent(totals)) : null;
  // Only raising the discount above the user's own limit is blocked here: one already
  // on the order may be kept or lowered (the server decides who it was allowed for).
  const before = totalsFor(lines, stored, pricing, orderType).totals;
  const previous = before ? new Decimal(discountPercent(before)) : new Decimal(0);
  const overLimit =
    percent !== null && discountChanged(stored, discount) && percent.gt(previous.plus(TOLERANCE)) && percent.gt(new Decimal(myLimit).plus(TOLERANCE));

  function submit(e: FormEvent) {
    e.preventDefault();
    // React events bubble through portals: never let this submit reach the payment form.
    e.stopPropagation();
    if (error || overLimit) return;
    onApply({ discount });
  }

  return (
    <Box component="form" onSubmit={submit} noValidate>
      <DialogTitle>Discount</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
          Your limit: <b>{pctLabel(myLimit)}</b>
        </Typography>
        <Segmented
          fullWidth
          ariaLabel="Discount type"
          value={type}
          onChange={setType}
          options={[
            { value: "PERCENT", label: "Percent" },
            { value: "FIXED", label: "Amount" },
          ]}
          sx={{ mb: 2 }}
        />
        <TextField
          autoFocus
          fullWidth
          label={type === "PERCENT" ? "Discount percent" : "Discount amount"}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          error={error !== null || overLimit}
          helperText={
            error ??
            (overLimit
              ? `Your discount limit is ${pctLabel(myLimit)}`
              : totals && !blank
                ? `−${taka(totals.orderDiscountAmount)} · ${percent ? pctLabel(percent.toFixed(2)) : ""} of the bill · new total ${taka(totals.total)}`
                : "Leave empty for no discount")
          }
          slotProps={{
            htmlInput: { inputMode: "decimal", maxLength: 12 },
            input: {
              endAdornment: <InputAdornment position="end">{type === "PERCENT" ? "%" : "৳"}</InputAdornment>,
            },
          }}
        />
      </DialogContent>
      <DialogActions>
        {stored.type !== "NONE" || current.type !== "NONE" ? (
          <Button onClick={() => onApply({ discount: { type: "NONE", value: "0" } })} sx={{ mr: "auto" }} color="inherit">
            Remove discount
          </Button>
        ) : null}
        <Button onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="contained" disabled={error !== null || overLimit}>
          Apply
        </Button>
      </DialogActions>
    </Box>
  );
}

/** Final order discount (percent / fixed), up to the user's own limit. */
export default function DiscountDialog(props: Props) {
  return (
    <Dialog open={props.open} onClose={props.onClose} maxWidth="xs" fullWidth>
      {props.open ? <Form {...props} /> : null}
    </Dialog>
  );
}
