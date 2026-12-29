"use client";

import { useCallback, useMemo, useState, useTransition } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import FormControlLabel from "@mui/material/FormControlLabel";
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
import { ui } from "@/theme/tokens";
import IconAction from "@/components/admin/IconAction";
import Badge from "@/components/ui/Badge";
import EmptyState from "@/components/ui/EmptyState";
import Panel from "@/components/ui/Panel";
import { useToast, type Toast } from "@/components/ui/Toast";
import { callAction } from "@/lib/call-action";
import { createTestPrintAction, deletePrinterAction, reportTestPrintAction, savePrintSettingsAction, setDefaultPrinterAction } from "./actions";
import PrinterForm from "./PrinterForm";

export type ShopInfo = {
  name: string;
  logoUrl: string | null;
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

/** Runs a test print for `printer` (TEST job → browser → report). */
async function testPrint(printer: PrinterConfig): Promise<Toast> {
  const created = await callAction(() => createTestPrintAction({ printerId: printer.id }));
  if (!created.ok) return { severity: "error", message: created.error };
  const outcome = await printTicket(created.data, {
    report: (jobId, status, error) => reportTestPrintAction({ jobId, status, error }),
  });
  return outcome.status === "SUCCESS"
    ? { severity: "success", message: `Test page for ${printer.name} sent to the browser's print window` }
    : { severity: "error", message: `Print failed: ${outcome.error ?? "unknown error"}` };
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
  const toast = useToast();
  const [testing, setTesting] = useState<number | null>(null);
  const [busy, startBusy] = useTransition();

  const openDialog = (editing: PrinterConfig | null) => setDialog((d) => ({ open: true, editing, key: d.key + 1 }));

  const run = useCallback(
    <T,>(action: () => Promise<ActionResult<T>>, success: (data: T) => string, after?: () => void) =>
      startBusy(async () => {
        const r = await callAction(action);
        toast(r.ok ? { severity: "success", message: success(r.data) } : { severity: "error", message: r.error });
        after?.();
      }),
    [toast],
  );

  const saveKitchen = (on: boolean) =>
    startBusy(async () => {
      const r = await callAction(() => savePrintSettingsAction({ kitchenTicketEnabled: on }));
      if (r.ok) setKitchen(r.data.kitchenTicketEnabled);
      toast(r.ok ? { severity: "success", message: `Kitchen tickets turned ${on ? "on" : "off"}` } : { severity: "error", message: r.error });
    });

  const columns = useMemo<ColumnDef<PrinterConfig>[]>(() => {
    const test = async (p: PrinterConfig) => {
      setTesting(p.id);
      try {
        toast(await testPrint(p));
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
                  <Star size={16} fill={ui.accent} color={ui.accent} aria-label="Default" />
                </Tooltip>
              ) : null}
              {p.printsKitchenTickets ? <Badge tone="accent">Kitchen</Badge> : null}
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
          (getValue<boolean>() ? <Badge tone="good">On</Badge> : <Badge>Off</Badge>),
      },
      {
        id: "actions",
        header: "",
        meta: { align: "right", width: 190 },
        cell: ({ row }) => {
          const p = row.original;
          return (
            <Box sx={{ display: "inline-flex", gap: 0.5 }}>
              <IconAction title="Print a test page" label={`Test print on ${p.name}`} disabled={testing !== null} onClick={() => test(p)} icon={testing === p.id ? <CircularProgress size={16} /> : <PrinterIcon size={17} />} />
              <IconAction
                title={p.isDefault ? "Default printer" : "Make default"}
                label={`Make ${p.name} the default printer`}
                disabled={busy || p.isDefault || !p.isActive}
                onClick={() => run(() => setDefaultPrinterAction({ id: p.id }), () => `${p.name} is now the default printer`)}
                icon={<Star size={17} />}
              />
              <IconAction title="Edit" label={`Edit ${p.name}`} disabled={busy} onClick={() => openDialog(p)} icon={<Pencil size={17} />} />
              <IconAction title="Delete" label={`Delete ${p.name}`} danger disabled={busy} onClick={() => setToDelete(p)} icon={<Trash2 size={17} />} />
            </Box>
          );
        },
      },
    ];
  }, [busy, testing, run, toast]);

  return (
    <>
      <PageHeader
        title="Printers"
        description="Paper size and receipt layout for each printer. Receipts print through this browser to any printer installed in Windows."
        actions={
          <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => openDialog(null)}>
            Add printer
          </Button>
        }
      />

      <Panel sx={{ mb: 2 }}>
        <FormControlLabel
          control={<Switch checked={kitchen} onChange={(_, v) => saveKitchen(v)} disabled={busy} />}
          label="Print kitchen tickets when an order is placed"
        />
      </Panel>

      <DataTable
        ariaLabel="Printers"
        columns={columns}
        data={printers}
        getRowId={(r) => String(r.id)}
        rowSx={(r) => (r.isActive ? undefined : { "& td": { color: "text.secondary" } })}
        emptyState={
          <EmptyState
            icon={<PrinterIcon size={24} />}
            title="No printers yet"
            hint="Add one to choose the paper size, print receipts after payment and set what they show."
            action={
              <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => openDialog(null)}>
                Add printer
              </Button>
            }
          />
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
            toast({ severity: "success", message: created ? `${p.name} added` : `${p.name} saved` });
          }}
          onTest={async (p) => toast(await testPrint(p))}
        />
      ) : null}

      <ConfirmDialog
        open={toDelete !== null}
        title={`Delete ${toDelete?.name ?? "printer"}?`}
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
    </>
  );
}
