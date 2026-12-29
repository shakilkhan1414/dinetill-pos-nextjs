"use client";

import { useMemo, useState, useTransition } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import FormControlLabel from "@mui/material/FormControlLabel";
import MenuItem from "@mui/material/MenuItem";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import {
  DEFAULT_RECEIPT_FIELDS,
  RECEIPT_FIELD_KEYS,
  RECEIPT_LOGO_URL,
  buildReceipt,
  toHtml,
  type ReceiptFieldKey,
  type ReceiptFields,
} from "@/lib/receipt";
import { sampleReceipt } from "./sample-receipt";
import type { ActionResult } from "@/server/action";
import type { PrinterConfig } from "@/server/printing/printers";
import { defaultCharsPerLine, printerInput, type PrinterInput } from "@/server/printing/schemas";
import { brand } from "@/theme/theme";
import { createPrinterAction, updatePrinterAction } from "./actions";
import type { ShopInfo } from "./PrintersClient";

const FIELD_LABELS: Record<ReceiptFieldKey, string> = {
  logo: "Logo",
  shopName: "Shop name",
  tagline: "Tagline",
  address: "Address",
  phone: "Phone",
  invoice: "Invoice no.",
  dateTime: "Date & time",
  cashier: "Cashier",
  items: "Items",
  quantities: "Quantities",
  unitPrices: "Unit prices",
  subtotal: "Subtotal",
  discount: "Discount",
  tax: "Tax / VAT",
  grandTotal: "Grand total",
  paymentMethod: "Payment method",
  paidAmount: "Paid amount",
  changeAmount: "Change",
  footer: "Footer",
};

type Paper = "58" | "80" | "custom";

type FormState = {
  name: string;
  paper: Paper;
  paperWidthMm: string;
  charsPerLine: string;
  isDefault: boolean;
  printsKitchenTickets: boolean;
  autoPrint: boolean;
  copies: number;
  receiptFields: ReceiptFields;
  isActive: boolean;
};

function initialState(p: PrinterConfig | null, isFirst: boolean): FormState {
  if (!p) {
    return {
      name: "",
      paper: "80",
      paperWidthMm: "80",
      charsPerLine: "48",
      isDefault: isFirst,
      printsKitchenTickets: false,
      autoPrint: true,
      copies: 1,
      receiptFields: { ...DEFAULT_RECEIPT_FIELDS },
      isActive: true,
    };
  }
  const paper: Paper =
    p.paperWidthMm === 58 && p.charsPerLine === 32 ? "58" : p.paperWidthMm === 80 && p.charsPerLine === 48 ? "80" : "custom";
  return {
    name: p.name,
    paper,
    paperWidthMm: String(p.paperWidthMm),
    charsPerLine: String(p.charsPerLine),
    isDefault: p.isDefault,
    printsKitchenTickets: p.printsKitchenTickets,
    autoPrint: p.autoPrint,
    copies: p.copies,
    receiptFields: { ...p.receiptFields },
    isActive: p.isActive,
  };
}

const num = (s: string) => (s.trim() === "" ? undefined : Number(s));

function toInput(f: FormState): PrinterInput {
  return {
    name: f.name,
    paperWidthMm: num(f.paperWidthMm) ?? Number.NaN,
    charsPerLine: num(f.charsPerLine),
    isDefault: f.isDefault,
    printsKitchenTickets: f.printsKitchenTickets,
    autoPrint: f.autoPrint,
    copies: f.copies,
    receiptFields: f.receiptFields,
    isActive: f.isActive,
  } as PrinterInput;
}

function ReceiptPreview({ html, paperWidthMm }: { html: string; paperWidthMm: number }) {
  // 1mm ≈ 3.78px at 96 dpi.
  const width = Math.round(Math.min(112, Math.max(40, paperWidthMm || 80)) * 3.78);
  return (
    <Box
      component="iframe"
      title="Receipt preview"
      srcDoc={html}
      sandbox=""
      sx={{
        width,
        maxWidth: "100%",
        height: 520,
        border: `1px solid ${brand.line}`,
        borderRadius: "8px",
        bgcolor: "#fff",
        boxShadow: "0 6px 18px rgba(43,37,35,0.08)",
      }}
    />
  );
}

function Toggle({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return <FormControlLabel control={<Switch checked={checked} onChange={(_, v) => onChange(v)} disabled={disabled} />} label={label} />;
}

export default function PrinterForm({
  editing,
  isFirst,
  shop,
  onClose,
  onSaved,
  onTest,
}: {
  editing: PrinterConfig | null;
  isFirst: boolean;
  shop: ShopInfo;
  onClose: () => void;
  onSaved: (p: PrinterConfig, created: boolean) => void;
  onTest: (p: PrinterConfig) => Promise<void>;
}) {
  const [f, setF] = useState<FormState>(() => initialState(editing, isFirst));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const [testing, setTesting] = useState(false);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setF((s) => ({ ...s, [k]: v }));
    setErrors((e) => (e[k as string] ? { ...e, [k as string]: "" } : e));
  };

  const setPaper = (paper: Paper) =>
    setF((s) =>
      paper === "custom"
        ? { ...s, paper }
        : { ...s, paper, paperWidthMm: paper, charsPerLine: String(defaultCharsPerLine(Number(paper))) },
    );

  const width = Number(f.paperWidthMm) || 80;
  const cols = Math.min(64, Math.max(24, Number(f.charsPerLine) || defaultCharsPerLine(width)));
  const previewHtml = useMemo(
    () =>
      toHtml(buildReceipt(sampleReceipt(shop), f.receiptFields), {
        paperWidthMm: width,
        charsPerLine: cols,
        logoUrl: RECEIPT_LOGO_URL,
      }),
    [shop, f.receiptFields, width, cols],
  );

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(undefined);
    const input = toInput(f);
    const parsed = printerInput.safeParse(input);
    if (!parsed.success) {
      const fe: Record<string, string> = {};
      for (const i of parsed.error.issues) fe[String(i.path[0] ?? "_")] ??= i.message;
      setErrors(fe);
      return;
    }
    startTransition(async () => {
      let r: ActionResult<PrinterConfig>;
      try {
        r = editing ? await updatePrinterAction({ id: editing.id, printer: input }) : await createPrinterAction(input);
      } catch {
        r = { ok: false, error: "Could not reach the server. Please try again." };
      }
      if (r.ok) {
        onSaved(r.data, !editing);
        return;
      }
      const fe = r.fieldErrors ?? {};
      setErrors(fe);
      if (!Object.keys(fe).some((k) => k in f)) setFormError(r.error);
    });
  };

  const busy = pending || testing;
  const err = (k: string) => errors[k] || undefined;

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="lg" fullWidth aria-labelledby="printer-dialog-title">
      <Box component="form" noValidate onSubmit={submit}>
        <DialogTitle id="printer-dialog-title" sx={{ fontWeight: 700 }}>
          {editing ? `Edit ${editing.name}` : "Add printer"}
        </DialogTitle>
        <DialogContent sx={{ display: "grid", gap: 3, gridTemplateColumns: { xs: "1fr", md: "minmax(0,1fr) auto" }, pt: "8px !important" }}>
          <Box sx={{ display: "grid", gap: 2.5, alignContent: "start" }}>
            {formError ? <Alert severity="error">{formError}</Alert> : null}
            <TextField
              label="Name"
              autoFocus
              value={f.name}
              onChange={(e) => set("name", e.target.value)}
              disabled={busy}
              error={!!err("name")}
              helperText={err("name") ?? "e.g. Counter printer, Kitchen printer"}
              slotProps={{ htmlInput: { maxLength: 60 } }}
            />

            <Box>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>
                Paper
              </Typography>
              <ToggleButtonGroup exclusive size="small" value={f.paper} onChange={(_, v: Paper | null) => v && setPaper(v)} disabled={busy}>
                <ToggleButton value="58" sx={{ textTransform: "none", px: 2 }}>
                  58mm · 32 chars
                </ToggleButton>
                <ToggleButton value="80" sx={{ textTransform: "none", px: 2 }}>
                  80mm · 48 chars
                </ToggleButton>
                <ToggleButton value="custom" sx={{ textTransform: "none", px: 2 }}>
                  Custom
                </ToggleButton>
              </ToggleButtonGroup>
              {f.paper === "custom" ? (
                <Box sx={{ display: "flex", gap: 1, mt: 1.5, flexWrap: "wrap" }}>
                  <TextField
                    label="Paper width (mm)"
                    type="number"
                    value={f.paperWidthMm}
                    onChange={(e) => set("paperWidthMm", e.target.value)}
                    disabled={busy}
                    error={!!err("paperWidthMm")}
                    helperText={err("paperWidthMm") ?? "40–112"}
                    sx={{ width: 170 }}
                  />
                  <TextField
                    label="Characters per line"
                    type="number"
                    value={f.charsPerLine}
                    onChange={(e) => set("charsPerLine", e.target.value)}
                    disabled={busy}
                    error={!!err("charsPerLine")}
                    helperText={err("charsPerLine") ?? "24–64"}
                    sx={{ width: 170 }}
                  />
                </Box>
              ) : null}
            </Box>

            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, columnGap: 2 }}>
              <Toggle label="Default receipt printer" checked={f.isDefault} onChange={(v) => set("isDefault", v)} disabled={busy} />
              <Toggle label="Prints kitchen tickets" checked={f.printsKitchenTickets} onChange={(v) => set("printsKitchenTickets", v)} disabled={busy} />
              <Toggle label="Auto-print after payment" checked={f.autoPrint} onChange={(v) => set("autoPrint", v)} disabled={busy} />
              <Toggle label="Active" checked={f.isActive} onChange={(v) => set("isActive", v)} disabled={busy} />
            </Box>

            <Box sx={{ display: "flex", gap: 2, flexWrap: "wrap" }}>
              <TextField
                select
                label="Copies"
                value={f.copies}
                onChange={(e) => set("copies", Number(e.target.value))}
                disabled={busy}
                sx={{ width: 120 }}
              >
                {[1, 2, 3].map((n) => (
                  <MenuItem key={n} value={n}>
                    {n}
                  </MenuItem>
                ))}
              </TextField>
            </Box>

            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                On the receipt
              </Typography>
              <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", sm: "repeat(3, 1fr)" } }}>
                {RECEIPT_FIELD_KEYS.map((k) => (
                  <FormControlLabel
                    key={k}
                    control={
                      <Checkbox
                        size="small"
                        checked={f.receiptFields[k]}
                        onChange={(_, v) => set("receiptFields", { ...f.receiptFields, [k]: v })}
                        disabled={busy}
                      />
                    }
                    label={<Typography variant="body2">{FIELD_LABELS[k]}</Typography>}
                  />
                ))}
              </Box>
            </Box>
          </Box>

          <Box sx={{ display: "grid", justifyItems: "center", alignContent: "start", gap: 1 }}>
            <Typography variant="subtitle2">Live preview</Typography>
            <ReceiptPreview html={previewHtml} paperWidthMm={width} />
            <Typography variant="caption" sx={{ color: "text.secondary", maxWidth: 300, textAlign: "center" }}>
              Sample order, exactly as it prints.
            </Typography>
          </Box>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
          {editing ? (
            <Button
              onClick={async () => {
                setTesting(true);
                try {
                  await onTest(editing);
                } finally {
                  setTesting(false);
                }
              }}
              disabled={busy}
              color="inherit"
              sx={{ mr: "auto" }}
              startIcon={testing ? <CircularProgress size={14} /> : undefined}
              title="Prints with the saved settings"
            >
              Test print (saved settings)
            </Button>
          ) : null}
          <Button onClick={onClose} disabled={busy} color="inherit">
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={busy} startIcon={pending ? <CircularProgress size={16} color="inherit" /> : undefined}>
            {editing ? "Save changes" : "Add printer"}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
