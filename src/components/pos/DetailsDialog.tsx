"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import Checkbox from "@mui/material/Checkbox";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import FormControlLabel from "@mui/material/FormControlLabel";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { UserRound, X } from "lucide-react";
import { addCustomerAction, searchCustomersAction } from "@/app/(pos)/pos/actions";
import SearchField from "@/components/ui/SearchField";
import Segmented from "@/components/ui/Segmented";
import { isPhone, normalisePhone } from "@/lib/phone";
import type { CustomerCard } from "@/server/customers/customers";
import { PHONE_TAKEN } from "@/server/customers/schemas";
import { ORDER_TYPE_LABELS, ORDER_TYPES } from "@/server/pos/schemas";
import type { FloorTable } from "@/server/tables/tables";
import { ui } from "@/theme/tokens";
import { taka, type OrderDetails } from "./cart-store";
import { OrderTypeIcon } from "./order-ui";

export const TYPE_OPTIONS = ORDER_TYPES.map((t) => ({ value: t, label: ORDER_TYPE_LABELS[t], icon: <OrderTypeIcon type={t} size={16} /> }));

type Props = {
  open: boolean;
  value: OrderDetails;
  tables: FloorTable[];
  /** Tables with an unpaid order (this order's own table excluded). */
  occupied: Set<number>;
  /** The shop's usual delivery fee. */
  usualFee: string;
  saveLabel: string;
  onClose: () => void;
  /** Resolves to false when it could not be saved (the dialog stays open). */
  onSave: (details: OrderDetails) => boolean | Promise<boolean>;
};

const GONE = "Couldn't reach the server. Check the connection and try again.";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Box component="section">
      <Typography component="h3" sx={{ fontSize: 14, fontWeight: 700, mb: 1 }}>
        {title}
      </Typography>
      {children}
    </Box>
  );
}

function TablePicker({ tables, occupied, value, onPick }: { tables: FloorTable[]; occupied: Set<number>; value: number | null; onPick: (t: FloorTable | null) => void }) {
  const areas = [...new Set(tables.map((t) => t.area))];
  return (
    <Box sx={{ display: "grid", gap: 1.5 }}>
      {areas.map((area) => (
        <Box key={area} role="group" aria-label={area || "Tables"}>
          {areas.length > 1 ? <Typography sx={{ fontSize: 13, color: ui.muted, mb: 0.75 }}>{area}</Typography> : null}
          <Box sx={{ display: "grid", gap: 0.75, gridTemplateColumns: "repeat(auto-fill, minmax(76px, 1fr))" }}>
            {tables
              .filter((t) => t.area === area)
              .map((t) => {
                const on = t.id === value;
                const busy = occupied.has(t.id);
                return (
                  <ButtonBase
                    key={t.id}
                    aria-pressed={on}
                    onClick={() => onPick(on ? null : t)}
                    sx={{
                      flexDirection: "column",
                      minHeight: 56,
                      borderRadius: "11px",
                      border: `1px solid ${on ? ui.primary : busy ? "transparent" : ui.line}`,
                      boxShadow: on ? `inset 0 0 0 1px ${ui.primary}` : "none",
                      bgcolor: on ? ui.primarySoft : busy ? ui.accentSoft : ui.surface,
                      "&:hover": { borderColor: ui.primary },
                      "&:focus-visible": { outline: `2px solid ${ui.primary}`, outlineOffset: 2 },
                    }}
                  >
                    <Box component="span" sx={{ fontWeight: 700, fontSize: 15 }}>
                      {t.name}
                    </Box>
                    <Box component="span" sx={{ fontSize: 12, color: busy ? ui.accentInk : ui.muted }}>
                      {busy ? "In use" : `${t.seats} seats`}
                    </Box>
                  </ButtonBase>
                );
              })}
          </Box>
        </Box>
      ))}
    </Box>
  );
}

function CustomerSearch({ onPick }: { onPick: (c: CustomerCard) => void }) {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<CustomerCard[] | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    const n = ++seq.current;
    const t = window.setTimeout(
      () => {
        searchCustomersAction({ query })
          .then((res) => {
            if (n === seq.current) setRows(res.ok ? res.data : []);
          })
          .catch(() => {
            if (n === seq.current) setRows([]);
          });
      },
      query ? 250 : 0,
    );
    return () => window.clearTimeout(t);
  }, [query]);
  return (
    <Box>
      <SearchField value={query} onChange={setQuery} placeholder="Find a customer by name or phone" sx={{ width: { xs: "100%", sm: "100%" } }} />
      {rows && rows.length > 0 ? (
        <Box component="ul" aria-label="Customers" sx={{ listStyle: "none", m: 0, mt: 0.75, p: 0, maxHeight: 184, overflowY: "auto", borderRadius: "12px", border: `1px solid ${ui.line}` }}>
          {rows.map((c) => (
            <li key={c.id}>
              <ButtonBase onClick={() => onPick(c)} sx={{ width: "100%", justifyContent: "space-between", textAlign: "left", gap: 2, px: 1.5, minHeight: 44, "&:hover, &:focus-visible": { bgcolor: ui.hover } }}>
                <Typography component="span" noWrap sx={{ fontWeight: 600, fontSize: 14.5 }}>
                  {c.name}
                </Typography>
                <Typography component="span" sx={{ fontSize: 13.5, color: ui.muted, flexShrink: 0 }}>
                  {c.phone}
                </Typography>
              </ButtonBase>
            </li>
          ))}
        </Box>
      ) : rows && query ? (
        <Typography role="status" sx={{ mt: 0.75, fontSize: 13.5, color: ui.muted }}>
          No customer matches. Enter the name and phone below.
        </Typography>
      ) : null}
    </Box>
  );
}

function Form({ value, tables, occupied, usualFee, saveLabel, onClose, onSave }: Omit<Props, "open">) {
  const [d, setD] = useState(value);
  const [remember, setRemember] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<OrderDetails>) => {
    setD((x) => ({ ...x, ...patch }));
    setErrors({});
    setError(null);
  };
  const delivery = d.orderType === "DELIVERY";
  const canRemember = d.customerId === null && d.customerName.trim() !== "" && d.customerPhone.trim() !== "";

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const found: Record<string, string> = {};
    const phone = d.customerPhone.trim();
    if (phone && !isPhone(normalisePhone(phone))) found.customerPhone = "Enter a valid phone number";
    if (delivery && !phone) found.customerPhone = "Phone is required for delivery";
    if (delivery && !d.deliveryAddress.trim()) found.deliveryAddress = "Address is required for delivery";
    if (delivery && d.deliveryCharge && !/^\d{1,10}(\.\d{1,2})?$/.test(d.deliveryCharge)) found.deliveryCharge = "Enter an amount like 60 or 60.50";
    setErrors(found);
    if (Object.keys(found).length) return;

    setSaving(true);
    try {
      let next = d;
      if (canRemember && remember) {
        const res = await addCustomerAction({ name: d.customerName, phone, address: delivery ? d.deliveryAddress : undefined });
        if (res.ok) next = { ...d, customerId: res.data.id };
        else if (res.error === PHONE_TAKEN) {
          // Already a customer: link the order to them, under the name given now.
          const match = await searchCustomersAction({ query: normalisePhone(phone) });
          if (match.ok && match.data.length === 1) next = { ...d, customerId: match.data[0].id };
        } else {
          setErrors(res.fieldErrors ?? {});
          setError(res.error);
          return;
        }
      }
      if (await onSave(next)) onClose();
    } catch {
      setError(GONE);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Box component="form" onSubmit={submit} noValidate sx={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
      <DialogTitle>Order details</DialogTitle>
      <DialogContent sx={{ display: "grid", gap: 2.5, alignContent: "start" }}>
        <Segmented fullWidth ariaLabel="Order type" value={d.orderType} options={TYPE_OPTIONS} onChange={(orderType) => set({ orderType })} />

        {d.orderType === "DINE_IN" ? (
          <Section title="Table">
            {tables.length > 0 ? (
              <TablePicker tables={tables} occupied={occupied} value={d.tableId} onPick={(t) => set({ tableId: t?.id ?? null, tableNo: t?.name ?? "" })} />
            ) : (
              <TextField label="Table number" value={d.tableNo} onChange={(e) => set({ tableNo: e.target.value })} fullWidth slotProps={{ htmlInput: { maxLength: 20 } }} />
            )}
          </Section>
        ) : null}

        <Section title="Customer">
          <Box sx={{ display: "grid", gap: 1.25 }}>
            {d.customerId !== null ? (
              <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, p: 1, pl: 1.5, borderRadius: "12px", bgcolor: ui.primarySoft }}>
                <UserRound size={18} color={ui.primaryStrong} aria-hidden />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography noWrap sx={{ fontWeight: 650, fontSize: 14.5 }}>
                    {d.customerName}
                  </Typography>
                  <Typography sx={{ fontSize: 13, color: ui.muted }}>{d.customerPhone}</Typography>
                </Box>
                <IconButton aria-label="Remove the customer" onClick={() => set({ customerId: null, customerName: "", customerPhone: "" })}>
                  <X size={18} />
                </IconButton>
              </Box>
            ) : (
              <>
                <CustomerSearch
                  onPick={(c) => set({ customerId: c.id, customerName: c.name, customerPhone: c.phone, ...(c.address && !d.deliveryAddress.trim() ? { deliveryAddress: c.address } : {}) })}
                />
                <Box sx={{ display: "grid", gap: 1.25, gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" } }}>
                  <TextField label="Name" value={d.customerName} onChange={(e) => set({ customerName: e.target.value })} slotProps={{ htmlInput: { maxLength: 100, autoComplete: "off" } }} />
                  <TextField
                    label={delivery ? "Phone (required)" : "Phone"}
                    value={d.customerPhone}
                    onChange={(e) => set({ customerPhone: e.target.value })}
                    error={!!errors.customerPhone}
                    helperText={errors.customerPhone}
                    slotProps={{ htmlInput: { inputMode: "tel", maxLength: 30, autoComplete: "off" } }}
                  />
                </Box>
                {canRemember ? (
                  <FormControlLabel control={<Checkbox checked={remember} onChange={(e) => setRemember(e.target.checked)} />} label="Save to the customer list" sx={{ mt: -0.5 }} />
                ) : null}
              </>
            )}
          </Box>
        </Section>

        {delivery ? (
          <Section title="Delivery">
            <Box sx={{ display: "grid", gap: 1.25 }}>
              <TextField
                label="Address (required)"
                value={d.deliveryAddress}
                onChange={(e) => set({ deliveryAddress: e.target.value })}
                multiline
                minRows={2}
                error={!!errors.deliveryAddress}
                helperText={errors.deliveryAddress}
                slotProps={{ htmlInput: { maxLength: 500 } }}
              />
              <TextField
                label="Delivery fee"
                value={d.deliveryCharge}
                onChange={(e) => set({ deliveryCharge: e.target.value.replace(/[^\d.]/g, "") })}
                placeholder={usualFee}
                error={!!errors.deliveryCharge}
                helperText={errors.deliveryCharge ?? `Leave empty for the usual ${taka(usualFee)}`}
                slotProps={{ htmlInput: { inputMode: "decimal", maxLength: 13 }, input: { startAdornment: <InputAdornment position="start">৳</InputAdornment> }, inputLabel: { shrink: true } }}
              />
            </Box>
          </Section>
        ) : null}

        <TextField label="Order note" value={d.note} onChange={(e) => set({ note: e.target.value })} multiline fullWidth slotProps={{ htmlInput: { maxLength: 500 } }} />
        {error ? <Alert severity="error">{error}</Alert> : null}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" variant="contained" disabled={saving} startIcon={saving ? <CircularProgress size={16} sx={{ color: "inherit" }} /> : null}>
          {saveLabel}
        </Button>
      </DialogActions>
    </Box>
  );
}

/** Type, table, customer, delivery and note of an order: while it is taken, and later while it is open. */
export default function DetailsDialog({ open, ...props }: Props) {
  return (
    <Dialog open={open} onClose={props.onClose} maxWidth="sm" fullWidth>
      {open ? <Form {...props} /> : null}
    </Dialog>
  );
}
