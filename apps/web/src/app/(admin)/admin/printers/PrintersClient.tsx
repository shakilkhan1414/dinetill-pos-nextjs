"use client";

import { useMemo, useState, useTransition } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import FormControlLabel from "@mui/material/FormControlLabel";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import Paper from "@mui/material/Paper";
import Snackbar from "@mui/material/Snackbar";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { Eye, EyeOff, Pencil, Plus, Printer as PrinterIcon, PlugZap, Star, Trash2 } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import DataTable from "@/components/admin/DataTable";
import PageHeader from "@/components/admin/PageHeader";
import { BridgeError, bridgeClient } from "@/lib/print/bridge-client";
import { outcomeMessage, printTicket } from "@/lib/print/print";
import type { ActionResult } from "@/server/action";
import type { PrinterConfig, PrintSettings } from "@/server/printing/printers";
import { brand } from "@/theme/theme";
import {
  createTestPrintAction,
  deletePrinterAction,
  reportTestPrintAction,
  savePrintSettingsAction,
  setDefaultPrinterAction,
} from "./actions";
import PrinterForm, { connectionSummary } from "./PrinterForm";

export type ShopInfo = {
  name: string;
  tagline: string | null;
  address: string | null;
  phone: string | null;
  header: string | null;
  footer: string | null;
  businessInfo: string | null;
  currencySymbol: string;
  taxEnabled: boolean;
  taxRate: string;
  taxInclusive: boolean;
  totalRounding: 0 | 1 | 5;
};

export type BridgeSettings = { url: string; token: string };

type Toast = { severity: "success" | "error" | "warning"; message: string };
type BridgeState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "online"; version: string }
  | { kind: "offline" | "unauthorized"; message: string };

const NETWORK_ERROR = "Could not reach the server. Please try again.";

async function call<T>(action: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await action();
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
}

/** Runs a test print for `printer` (TEST job → bridge / browser → report). */
export async function testPrint(printer: PrinterConfig, currencyLabel: string): Promise<Toast> {
  const created = await call(() => createTestPrintAction({ printerId: printer.id }));
  if (!created.ok) return { severity: "error", message: created.error };
  const outcome = await printTicket(created.data, {
    currencyLabel,
    report: async (jobId, status, error) => {
      await reportTestPrintAction({ jobId, status, error });
    },
  });
  return {
    severity: outcome.status === "SUCCESS" ? "success" : outcome.status === "FALLBACK_BROWSER" ? "warning" : "error",
    message: outcome.status === "SUCCESS" ? `Test page sent to ${printer.name}` : outcomeMessage(outcome),
  };
}

function BridgeCard({
  settings,
  onSaved,
  onToast,
  onBridgeChange,
}: {
  settings: PrintSettings;
  onSaved: (s: PrintSettings) => void;
  onToast: (t: Toast) => void;
  onBridgeChange: (b: BridgeSettings) => void;
}) {
  const [url, setUrl] = useState(settings.printBridgeUrl);
  const [token, setToken] = useState(settings.printBridgeToken ?? "");
  const [showToken, setShowToken] = useState(false);
  const [kitchen, setKitchen] = useState(settings.kitchenTicketEnabled);
  const [label, setLabel] = useState(settings.printCurrencyLabel);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<BridgeState>({ kind: "idle" });
  const [saving, startSaving] = useTransition();

  const check = async () => {
    setStatus({ kind: "checking" });
    const client = bridgeClient(url, token);
    try {
      const h = await client.health();
      await client.devices(); // proves the token
      setStatus({ kind: "online", version: h.version });
    } catch (e) {
      const be = e instanceof BridgeError ? e : new BridgeError("unreachable", "Print bridge is not running on this computer");
      setStatus({ kind: be.kind === "unauthorized" ? "unauthorized" : "offline", message: be.message });
    }
  };

  const save = () =>
    startSaving(async () => {
      setErrors({});
      const r = await call(() =>
        savePrintSettingsAction({ printBridgeUrl: url, printBridgeToken: token, kitchenTicketEnabled: kitchen, printCurrencyLabel: label }),
      );
      if (!r.ok) {
        setErrors(r.fieldErrors ?? {});
        onToast({ severity: "error", message: r.error });
        return;
      }
      setUrl(r.data.printBridgeUrl);
      setToken(r.data.printBridgeToken ?? "");
      onSaved(r.data);
      onBridgeChange({ url: r.data.printBridgeUrl, token: r.data.printBridgeToken ?? "" });
      onToast({ severity: "success", message: "Printing settings saved" });
    });

  const chip =
    status.kind === "online" ? (
      <Chip size="small" color="success" label={`Bridge online · v${status.version}`} />
    ) : status.kind === "offline" ? (
      <Chip size="small" color="error" variant="outlined" label="Bridge offline" />
    ) : status.kind === "unauthorized" ? (
      <Chip size="small" color="warning" label="Wrong token" />
    ) : status.kind === "checking" ? (
      <Chip size="small" label="Checking…" />
    ) : null;

  return (
    <Paper variant="outlined" sx={{ borderRadius: "14px", p: { xs: 2, md: 3 }, mb: 3 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mb: 0.5, flexWrap: "wrap" }}>
        <Typography variant="h6" component="h2" sx={{ fontWeight: 700 }}>
          Print bridge
        </Typography>
        {chip}
      </Box>
      <Typography variant="body2" sx={{ color: "text.secondary", mb: 2.5, maxWidth: 680 }}>
        The small Momobucks Print Bridge app on this computer sends receipts to USB, Bluetooth and LAN printers. Copy its token from
        %APPDATA%\MomobucksPrintBridge\config.json (it is also written to bridge.log there on every start).
      </Typography>
      {status.kind === "offline" || status.kind === "unauthorized" ? (
        <Alert severity={status.kind === "offline" ? "error" : "warning"} sx={{ mb: 2 }}>
          {status.message}
        </Alert>
      ) : null}
      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" } }}>
        <TextField
          label="Bridge address"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          disabled={saving}
          error={!!errors.printBridgeUrl}
          helperText={errors.printBridgeUrl ?? "Usually http://127.0.0.1:17777"}
        />
        <TextField
          label="Bridge token"
          type={showToken ? "text" : "password"}
          value={token}
          onChange={(e) => setToken(e.target.value)}
          disabled={saving}
          autoComplete="off"
          error={!!errors.printBridgeToken}
          helperText={errors.printBridgeToken ?? "From %APPDATA%\\MomobucksPrintBridge\\config.json (also in bridge.log)"}
          slotProps={{
            htmlInput: { spellCheck: false },
            input: {
              endAdornment: (
                <InputAdornment position="end">
                  <IconButton size="small" aria-label={showToken ? "Hide token" : "Show token"} onClick={() => setShowToken((v) => !v)}>
                    {showToken ? <EyeOff size={16} /> : <Eye size={16} />}
                  </IconButton>
                </InputAdornment>
              ),
            },
          }}
        />
        <FormControlLabel
          control={<Switch checked={kitchen} onChange={(_, v) => setKitchen(v)} disabled={saving} />}
          label="Print kitchen tickets when an order is placed"
        />
        <TextField
          label="Currency on printed receipts"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          disabled={saving}
          error={!!errors.printCurrencyLabel}
          helperText={errors.printCurrencyLabel ?? "Thermal printers can't print ৳ — e.g. Tk"}
          sx={{ maxWidth: 320 }}
          slotProps={{ htmlInput: { maxLength: 8 } }}
        />
      </Box>
      <Box sx={{ display: "flex", gap: 1.5, mt: 2.5, flexWrap: "wrap" }}>
        <Button
          variant="outlined"
          startIcon={status.kind === "checking" ? <CircularProgress size={16} /> : <PlugZap size={16} />}
          onClick={check}
          disabled={status.kind === "checking"}
        >
          Check connection
        </Button>
        <Button variant="contained" onClick={save} disabled={saving} startIcon={saving ? <CircularProgress size={16} color="inherit" /> : undefined}>
          Save settings
        </Button>
      </Box>
    </Paper>
  );
}

export default function PrintersClient({
  printers,
  settings: initialSettings,
  shop,
}: {
  printers: PrinterConfig[];
  settings: PrintSettings;
  shop: ShopInfo;
}) {
  const [settings, setSettings] = useState(initialSettings);
  const [bridge, setBridge] = useState<BridgeSettings>({ url: initialSettings.printBridgeUrl, token: initialSettings.printBridgeToken ?? "" });
  const [dialog, setDialog] = useState<{ open: boolean; editing: PrinterConfig | null; key: number }>({ open: false, editing: null, key: 0 });
  const [toDelete, setToDelete] = useState<PrinterConfig | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [testing, setTesting] = useState<number | null>(null);
  const [busy, startBusy] = useTransition();

  const openDialog = (editing: PrinterConfig | null) => setDialog((d) => ({ open: true, editing, key: d.key + 1 }));

  const run = <T,>(action: () => Promise<ActionResult<T>>, success: (data: T) => string, after?: () => void) =>
    startBusy(async () => {
      const r = await call(action);
      setToast(r.ok ? { severity: "success", message: success(r.data) } : { severity: "error", message: r.error });
      after?.();
    });

  const columns = useMemo<ColumnDef<PrinterConfig>[]>(() => {
    const test = async (p: PrinterConfig) => {
      setTesting(p.id);
      try {
        setToast(await testPrint(p, settings.printCurrencyLabel));
      } finally {
        setTesting(null);
      }
    };
    return [
      {
        accessorKey: "name",
        header: "Printer",
        cell: ({ row }) => {
          const p = row.original;
          return (
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
              <Typography sx={{ fontWeight: 700 }}>{p.name}</Typography>
              {p.isDefault ? (
                <Tooltip title="Default receipt printer">
                  <Star size={16} fill={brand.saffron} color={brand.saffron} aria-label="Default" />
                </Tooltip>
              ) : null}
              {p.printsKitchenTickets ? <Chip size="small" label="Kitchen" sx={{ bgcolor: "rgba(232,163,61,0.22)" }} /> : null}
            </Box>
          );
        },
      },
      {
        id: "connection",
        header: "Connection",
        cell: ({ row }) => <Typography variant="body2">{connectionSummary(row.original)}</Typography>,
      },
      {
        id: "paper",
        header: "Paper",
        meta: { hideOnMobile: true },
        cell: ({ row }) => (
          <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>
            {row.original.paperWidthMm}mm · {row.original.charsPerLine} chars
          </Typography>
        ),
      },
      {
        accessorKey: "isActive",
        header: "Status",
        cell: ({ getValue }) =>
          getValue<boolean>() ? (
            <Chip size="small" label="Active" color="success" variant="outlined" />
          ) : (
            <Chip size="small" label="Off" variant="outlined" />
          ),
      },
      {
        id: "actions",
        header: "Actions",
        meta: { align: "right", width: 190 },
        cell: ({ row }) => {
          const p = row.original;
          return (
            <Box sx={{ display: "inline-flex", gap: 0.5 }}>
              <Tooltip title="Test print">
                <span>
                  <IconButton size="small" aria-label={`Test print on ${p.name}`} disabled={testing !== null} onClick={() => test(p)}>
                    {testing === p.id ? <CircularProgress size={16} /> : <PrinterIcon size={16} />}
                  </IconButton>
                </span>
              </Tooltip>
              <Tooltip title={p.isDefault ? "Default printer" : "Make default"}>
                <span>
                  <IconButton
                    size="small"
                    aria-label={`Make ${p.name} the default printer`}
                    disabled={busy || p.isDefault || !p.isActive}
                    onClick={() => run(() => setDefaultPrinterAction({ id: p.id }), () => `${p.name} is now the default printer`)}
                  >
                    <Star size={16} />
                  </IconButton>
                </span>
              </Tooltip>
              <Tooltip title="Edit">
                <span>
                  <IconButton size="small" aria-label={`Edit ${p.name}`} onClick={() => openDialog(p)} disabled={busy}>
                    <Pencil size={16} />
                  </IconButton>
                </span>
              </Tooltip>
              <Tooltip title="Delete">
                <span>
                  <IconButton size="small" aria-label={`Delete ${p.name}`} disabled={busy} onClick={() => setToDelete(p)} sx={{ color: "error.main" }}>
                    <Trash2 size={16} />
                  </IconButton>
                </span>
              </Tooltip>
            </Box>
          );
        },
      },
    ];
  }, [busy, testing, settings.printCurrencyLabel]);

  return (
    <Box sx={{ maxWidth: 1080 }}>
      <PageHeader
        overline="Settings"
        title="Printers"
        description="Receipt and kitchen printers on USB, Bluetooth or the shop network. Test print to check each one."
        actions={
          <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => openDialog(null)}>
            Add printer
          </Button>
        }
      />

      <BridgeCard settings={settings} onSaved={setSettings} onToast={setToast} onBridgeChange={setBridge} />

      <DataTable
        ariaLabel="Printers"
        columns={columns}
        data={printers}
        getRowId={(r) => String(r.id)}
        rowSx={(r) => (r.isActive ? undefined : { "& td": { color: "text.secondary" } })}
        emptyState={
          <Box sx={{ display: "grid", justifyItems: "center", gap: 1 }}>
            <PrinterIcon size={40} color={brand.muted} aria-hidden />
            <Typography sx={{ fontWeight: 700 }}>No printers yet</Typography>
            <Typography sx={{ color: "text.secondary", maxWidth: 380 }}>
              Without a printer, receipts print through the browser. Add your thermal printer to print straight away.
            </Typography>
            <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => openDialog(null)} sx={{ mt: 1 }}>
              Add printer
            </Button>
          </Box>
        }
      />

      {dialog.open ? (
        <PrinterForm
          key={dialog.key}
          editing={dialog.editing}
          isFirst={printers.length === 0}
          bridge={bridge}
          shop={shop}
          currencyLabel={settings.printCurrencyLabel}
          onClose={() => setDialog((d) => ({ ...d, open: false }))}
          onSaved={(p, created) => {
            setDialog((d) => ({ ...d, open: false }));
            setToast({ severity: "success", message: created ? `${p.name} added` : `${p.name} saved` });
          }}
          onTest={async (p) => setToast(await testPrint(p, settings.printCurrencyLabel))}
        />
      ) : null}

      <ConfirmDialog
        open={toDelete !== null}
        title="Delete printer?"
        tone="danger"
        confirmLabel="Delete"
        loading={busy}
        message={`${toDelete?.name ?? "This printer"} will be removed. If it has printed before, it is switched off instead so its history stays.`}
        onClose={() => setToDelete(null)}
        onConfirm={() => {
          const p = toDelete;
          if (!p) return;
          run(
            () => deletePrinterAction({ id: p.id }),
            (r) => (r.deleted ? `${p.name} deleted` : `${p.name} switched off (it has print history)`),
            () => setToDelete(null),
          );
        }}
      />

      <Snackbar
        open={toast !== null}
        autoHideDuration={toast?.severity === "success" ? 4000 : 8000}
        onClose={(_, reason) => reason !== "clickaway" && setToast(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
      >
        {toast ? (
          <Alert severity={toast.severity} variant="filled" onClose={() => setToast(null)} sx={{ width: "100%" }}>
            {toast.message}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Box>
  );
}
