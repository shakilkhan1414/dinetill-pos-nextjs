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
import Paper from "@mui/material/Paper";
import Snackbar from "@mui/material/Snackbar";
import Switch from "@mui/material/Switch";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { Pencil, Plus, Printer as PrinterIcon, Star, Trash2 } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import DataTable from "@/components/admin/DataTable";
import PageHeader from "@/components/admin/PageHeader";
import { printTicket } from "@/lib/print";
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
import PrinterForm from "./PrinterForm";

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

type Toast = { severity: "success" | "error"; message: string };

const NETWORK_ERROR = "Could not reach the server. Please try again.";

async function call<T>(action: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await action();
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
}

/** Runs a test print for `printer` (TEST job → browser → report). */
async function testPrint(printer: PrinterConfig): Promise<Toast> {
  const created = await call(() => createTestPrintAction({ printerId: printer.id }));
  if (!created.ok) return { severity: "error", message: created.error };
  const outcome = await printTicket(created.data, {
    report: (jobId, status, error) => reportTestPrintAction({ jobId, status, error }),
  });
  return outcome.status === "SUCCESS"
    ? { severity: "success", message: `Test page for ${printer.name} sent to the browser's print window` }
    : { severity: "error", message: `Print failed — ${outcome.error ?? "unknown error"}` };
}

export default function PrintersClient({
  printers,
  settings,
  shop,
}: {
  printers: PrinterConfig[];
  settings: PrintSettings;
  shop: ShopInfo;
}) {
  const [kitchen, setKitchen] = useState(settings.kitchenTicketEnabled);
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

  const saveKitchen = (on: boolean) =>
    startBusy(async () => {
      const r = await call(() => savePrintSettingsAction({ kitchenTicketEnabled: on }));
      if (r.ok) setKitchen(r.data.kitchenTicketEnabled);
      setToast(r.ok ? { severity: "success", message: `Kitchen tickets turned ${on ? "on" : "off"}` } : { severity: "error", message: r.error });
    });

  const columns = useMemo<ColumnDef<PrinterConfig>[]>(() => {
    const test = async (p: PrinterConfig) => {
      setTesting(p.id);
      try {
        setToast(await testPrint(p));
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
  }, [busy, testing]);

  return (
    <Box sx={{ maxWidth: 1080 }}>
      <PageHeader
        overline="Settings"
        title="Printers"
        description="Paper size and receipt layout for each printer. Receipts print through this browser to any printer installed in Windows."
        actions={
          <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => openDialog(null)}>
            Add printer
          </Button>
        }
      />

      <Paper variant="outlined" sx={{ borderRadius: "14px", px: { xs: 2, md: 3 }, py: 1.5, mb: 3 }}>
        <FormControlLabel
          control={<Switch checked={kitchen} onChange={(_, v) => saveKitchen(v)} disabled={busy} />}
          label="Print kitchen tickets when an order is placed"
        />
      </Paper>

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
              Add one to choose the paper size, print receipts automatically after payment and set what they show.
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
          shop={shop}
          onClose={() => setDialog((d) => ({ ...d, open: false }))}
          onSaved={(p, created) => {
            setDialog((d) => ({ ...d, open: false }));
            setToast({ severity: "success", message: created ? `${p.name} added` : `${p.name} saved` });
          }}
          onTest={async (p) => setToast(await testPrint(p))}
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
