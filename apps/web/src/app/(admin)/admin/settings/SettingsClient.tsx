"use client";

import { useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import FormControlLabel from "@mui/material/FormControlLabel";
import InputAdornment from "@mui/material/InputAdornment";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import Snackbar from "@mui/material/Snackbar";
import Switch from "@mui/material/Switch";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { Archive, Copy, Printer, RefreshCw } from "lucide-react";
import PageHeader from "@/components/admin/PageHeader";
import type { ActionResult } from "@/server/action";
import type { BackupStatus } from "@/server/settings/backup";
import type { SettingsInput } from "@/server/settings/schemas";
import type { SettingsView } from "@/server/settings/settings";
import { brand } from "@/theme/theme";
import { backupStatusAction, saveSettingsAction } from "./actions";
import type { SettingsTab } from "./tabs";

type Toast = { severity: "success" | "error" | "info"; message: string };

const NETWORK_ERROR = "Could not reach the server. Please try again.";

async function call<T>(action: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await action();
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
}

/* ------------------------------------------------------------- form draft */

type Draft = {
  shopName: string;
  tagline: string;
  address: string;
  phone: string;
  weekStartDay: string;
  taxEnabled: boolean;
  taxRate: string;
  taxInclusive: boolean;
  totalRounding: string;
  takeawayChargePerItem: string;
  requireRegisterSession: boolean;
  invoicePrefix: string;
  invoicePadding: string;
  receiptHeader: string;
  receiptFooter: string;
  businessInfo: string;
  passwordMinLength: string;
  sessionTimeoutMinutes: string;
  backupFolder: string;
  backupKeepDays: string;
  backupTime: string;
};
type DraftKey = keyof Draft;

const NUMERIC = new Set<DraftKey>(["weekStartDay", "totalRounding", "invoicePadding", "passwordMinLength", "sessionTimeoutMinutes", "backupKeepDays"]);

type FormTab = Exclude<SettingsTab, "printing">;

const TAB_KEYS: Record<FormTab, DraftKey[]> = {
  general: ["shopName", "tagline", "address", "phone", "weekStartDay"],
  tax: ["taxEnabled", "taxRate", "taxInclusive", "totalRounding", "takeawayChargePerItem", "requireRegisterSession"],
  invoice: ["invoicePrefix", "invoicePadding", "receiptHeader", "receiptFooter", "businessInfo"],
  security: ["passwordMinLength", "sessionTimeoutMinutes"],
  backup: ["backupFolder", "backupKeepDays", "backupTime"],
};

const TAB_LABELS: Record<SettingsTab, string> = {
  general: "General",
  tax: "Tax & charges",
  invoice: "Invoice & receipt",
  security: "Security",
  backup: "Backup",
  printing: "Printing",
};

function draftOf(v: SettingsView): Draft {
  return {
    shopName: v.shopName,
    tagline: v.tagline ?? "",
    address: v.address ?? "",
    phone: v.phone ?? "",
    weekStartDay: String(v.weekStartDay),
    taxEnabled: v.taxEnabled,
    taxRate: v.taxRate,
    taxInclusive: v.taxInclusive,
    totalRounding: String(v.totalRounding),
    takeawayChargePerItem: v.takeawayChargePerItem,
    requireRegisterSession: v.requireRegisterSession,
    invoicePrefix: v.invoicePrefix,
    invoicePadding: String(v.invoicePadding),
    receiptHeader: v.receiptHeader ?? "",
    receiptFooter: v.receiptFooter ?? "",
    businessInfo: v.businessInfo ?? "",
    passwordMinLength: String(v.passwordMinLength),
    sessionTimeoutMinutes: String(v.sessionTimeoutMinutes),
    backupFolder: v.backupFolder ?? "",
    backupKeepDays: String(v.backupKeepDays),
    backupTime: v.backupTime,
  };
}

function payloadOf(d: Draft, keys: DraftKey[]): SettingsInput {
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const v = d[k];
    out[k] = NUMERIC.has(k) ? (String(v).trim() === "" ? Number.NaN : Number(v)) : v;
  }
  return out as SettingsInput;
}

const WEEK_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const dhakaDateTime = (d: Date | string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" }).format(new Date(d));

function fileSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/* -------------------------------------------------------------- pieces */

function Section({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <Box sx={{ mb: 3.5 }}>
      <Typography variant="h6" component="h2" sx={{ fontWeight: 700, mb: description ? 0.5 : 2 }}>
        {title}
      </Typography>
      {description ? (
        <Typography variant="body2" sx={{ color: "text.secondary", mb: 2, maxWidth: 680 }}>
          {description}
        </Typography>
      ) : null}
      {children}
    </Box>
  );
}

const grid = { display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" } } as const;

/* -------------------------------------------------------------- main */

export default function SettingsClient({
  settings: initial,
  backup: initialBackup,
  initialTab,
}: {
  settings: SettingsView;
  backup: BackupStatus;
  initialTab: SettingsTab;
}) {
  const [view, setView] = useState(initial);
  const [draft, setDraft] = useState<Draft>(() => draftOf(initial));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [backup, setBackup] = useState(initialBackup);
  const [toast, setToast] = useState<Toast | null>(null);
  const [saving, startSaving] = useTransition();
  const [refreshing, startRefresh] = useTransition();

  const saved = draftOf(view);
  const dirty = (t: SettingsTab) => t !== "printing" && TAB_KEYS[t].some((k) => draft[k] !== saved[k]);

  const set = <K extends DraftKey>(k: K, v: Draft[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setErrors((e) => (e[k] ? { ...e, [k]: "" } : e));
  };

  const text = (k: DraftKey, label: string, help?: ReactNode, extra: Partial<React.ComponentProps<typeof TextField>> = {}) => (
    <TextField
      label={label}
      value={draft[k] as string}
      onChange={(e) => set(k, e.target.value as never)}
      disabled={saving}
      error={!!errors[k]}
      helperText={errors[k] || help}
      {...extra}
    />
  );

  const toggle = (k: DraftKey, label: string) => (
    <FormControlLabel control={<Switch checked={draft[k] as boolean} onChange={(_, v) => set(k, v as never)} disabled={saving} />} label={label} />
  );

  const changeTab = (t: SettingsTab) => {
    setTab(t);
    const url = new URL(window.location.href);
    if (t === "general") url.searchParams.delete("tab");
    else url.searchParams.set("tab", t);
    window.history.replaceState(window.history.state, "", url);
  };

  const refreshBackup = () =>
    startRefresh(async () => {
      const r = await call(() => backupStatusAction());
      if (r.ok) setBackup(r.data);
      else setToast({ severity: "error", message: r.error });
    });

  const save = (t: FormTab) =>
    startSaving(async () => {
      setErrors({});
      const r = await call(() => saveSettingsAction(payloadOf(draft, TAB_KEYS[t])));
      if (!r.ok) {
        setErrors(r.fieldErrors ?? {});
        setToast({ severity: "error", message: r.error });
        return;
      }
      setView(r.data);
      // Keep unsaved edits on other tabs; show this tab's normalised values.
      const fresh = draftOf(r.data);
      setDraft((d) => {
        const next = { ...d };
        for (const k of TAB_KEYS[t]) (next as Record<DraftKey, unknown>)[k] = fresh[k];
        return next;
      });
      setToast({ severity: "success", message: `${TAB_LABELS[t]} saved` });
      if (t === "backup") refreshBackup();
    });

  const saveBar = (t: FormTab, note?: ReactNode) => (
    <Box sx={{ display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap", pt: 2, borderTop: `1px solid ${brand.line}` }}>
      <Button
        variant="contained"
        onClick={() => save(t)}
        disabled={saving || !dirty(t)}
        startIcon={saving ? <CircularProgress size={16} color="inherit" /> : undefined}
      >
        Save {TAB_LABELS[t].toLowerCase()}
      </Button>
      {dirty(t) ? (
        <Button variant="text" disabled={saving} onClick={() => setDraft((d) => ({ ...d, ...Object.fromEntries(TAB_KEYS[t].map((k) => [k, saved[k]])) }))}>
          Discard changes
        </Button>
      ) : null}
      {note ? (
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          {note}
        </Typography>
      ) : null}
    </Box>
  );

  const sampleInvoice = (() => {
    const prefix = draft.invoicePrefix.trim().toUpperCase() || "MB";
    const pad = Math.min(8, Math.max(1, Number(draft.invoicePadding) || 1));
    const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date()).replaceAll("-", "");
    return `${prefix}-${ymd}-${"1".padStart(pad, "0")}`;
  })();

  const installCommand = `powershell -ExecutionPolicy Bypass -File scripts\\backup\\install-backup-task.ps1 -BackupFolder "${
    view.backupFolder ?? "D:\\Momobucks\\Backups"
  }" -Time ${view.backupTime} -KeepDays ${view.backupKeepDays}`;

  const panels: Record<SettingsTab, ReactNode> = {
    general: (
      <>
        <Section title="Shop" description="Shown on receipts, bills and the POS header.">
          <Box sx={grid}>
            {text("shopName", "Shop name", undefined, { required: true, slotProps: { htmlInput: { maxLength: 80 } } })}
            {text("phone", "Phone", undefined, { slotProps: { htmlInput: { maxLength: 30 } } })}
            {text("tagline", "Tagline", "Optional, printed under the name", { slotProps: { htmlInput: { maxLength: 120 } } })}
            <TextField
              select
              label="Week starts on"
              value={draft.weekStartDay}
              onChange={(e) => set("weekStartDay", e.target.value)}
              disabled={saving}
              error={!!errors.weekStartDay}
              helperText={errors.weekStartDay || "Used by “This week” on the dashboard and reports"}
            >
              {WEEK_DAYS.map((d, i) => (
                <MenuItem key={d} value={String(i)}>
                  {d}
                </MenuItem>
              ))}
            </TextField>
            {text("address", "Address", undefined, { multiline: true, minRows: 2, sx: { gridColumn: { md: "1 / -1" } }, slotProps: { htmlInput: { maxLength: 500 } } })}
          </Box>
        </Section>
        {saveBar("general")}
      </>
    ),
    tax: (
      <>
        <Alert severity="info" sx={{ mb: 3 }}>
          Changes apply to new orders, and to open (unpaid) orders when they are next changed or paid. Completed orders keep their totals.
        </Alert>
        <Section title="VAT">
          <Box sx={grid}>
            {toggle("taxEnabled", "Charge VAT")}
            {toggle("taxInclusive", "Menu prices already include VAT")}
            {text("taxRate", "VAT rate", errors.taxRate ? undefined : "0 – 100, up to 2 decimals", {
              disabled: saving || !draft.taxEnabled,
              slotProps: { input: { endAdornment: <InputAdornment position="end">%</InputAdornment> }, htmlInput: { inputMode: "decimal" } },
            })}
            <TextField
              select
              label="Round the total to"
              value={draft.totalRounding}
              onChange={(e) => set("totalRounding", e.target.value)}
              disabled={saving}
              error={!!errors.totalRounding}
              helperText={errors.totalRounding || "Nearest step; the difference shows as “Rounding” on the receipt"}
            >
              <MenuItem value="0">No rounding (paisa)</MenuItem>
              <MenuItem value="1">Nearest 1 taka</MenuItem>
              <MenuItem value="5">Nearest 5 taka</MenuItem>
            </TextField>
          </Box>
        </Section>
        <Section title="Takeaway service charge" description="A charge added to every takeaway order for each item (quantity), e.g. 4 items at ৳10 = ৳40. It is added after VAT and is not discounted. Set 0 for no charge.">
          <Box sx={grid}>
            {text("takeawayChargePerItem", "Service charge per item", "Taka per item on takeaway orders; 0 = none", {
              slotProps: { input: { startAdornment: <InputAdornment position="start">৳</InputAdornment> }, htmlInput: { inputMode: "decimal" } },
            })}
          </Box>
        </Section>
        {saveBar("tax")}
      </>
    ),
    invoice: (
      <>
        <Section title="Invoice numbers" description="Only new invoices use a changed prefix or length; earlier invoice numbers never change.">
          <Box sx={grid}>
            {text("invoicePrefix", "Prefix", "1–10 letters or digits", {
              slotProps: { htmlInput: { maxLength: 10, style: { textTransform: "uppercase" } } },
            })}
            {text("invoicePadding", "Number digits", "1–8 (3 → 001)", { type: "number", slotProps: { htmlInput: { min: 1, max: 8 } } })}
          </Box>
          <Typography variant="body2" sx={{ mt: 1.5 }}>
            Next invoice looks like{" "}
            <Box component="span" sx={{ fontFamily: "monospace", fontWeight: 700, bgcolor: brand.creamDeep, px: 0.75, py: 0.25, borderRadius: 1 }}>
              {sampleInvoice}
            </Box>
          </Typography>
        </Section>
        <Section title="Receipt text" description="Up to 12 lines / 500 characters each. Printed centred on receipts and bills.">
          <Box sx={{ display: "grid", gap: 2 }}>
            {text("receiptHeader", "Header", "Above the items, e.g. “Welcome to Momobucks”", { multiline: true, minRows: 2 })}
            {text("receiptFooter", "Footer", "Below the total, e.g. “Thank you — come again!”", { multiline: true, minRows: 2 })}
            {text("businessInfo", "Business info", "BIN / VAT registration, trade licence…", { multiline: true, minRows: 2 })}
          </Box>
        </Section>
        {saveBar("invoice")}
      </>
    ),
    security: (
      <>
        <Section title="Passwords">
          <Box sx={grid}>
            {text("passwordMinLength", "Minimum password length", "6–64. Applies to new and reset passwords; existing ones keep working.", {
              type: "number",
              slotProps: { htmlInput: { min: 6, max: 64 } },
            })}
          </Box>
        </Section>
        <Section title="Sign-in length">
          <Box sx={grid}>
            {text(
              "sessionTimeoutMinutes",
              "Session length",
              `Staff must sign in again this long after signing in, however active they are: the clock does not reset (15 min – 7 days). ${Math.floor(Number(draft.sessionTimeoutMinutes) / 60) || 0} h ${
                Number(draft.sessionTimeoutMinutes) % 60 || 0
              } min. Applies to signed-in staff within a minute.`,
              {
                type: "number",
                slotProps: { input: { endAdornment: <InputAdornment position="end">min</InputAdornment> }, htmlInput: { min: 15, max: 10080 } },
              },
            )}
          </Box>
        </Section>
        {saveBar("security")}
      </>
    ),
    backup: (
      <>
        <BackupStatusCard status={backup} refreshing={refreshing} onRefresh={refreshBackup} />
        <Section
          title="Schedule"
          description="A daily Windows task backs up the database and uploaded images into this folder. Use a local drive letter, ideally a second disk or a USB drive; network paths (\\server\share) are not supported."
        >
          <Box sx={grid}>
            {text("backupFolder", "Backup folder", "Full path, e.g. D:\\Momobucks\\Backups", {
              sx: { gridColumn: { md: "1 / -1" } },
              slotProps: { htmlInput: { maxLength: 300, spellCheck: false } },
            })}
            {text("backupTime", "Daily at", "24-hour HH:MM", { type: "time" })}
            {text("backupKeepDays", "Keep backups for", "1–365 days; older archives are deleted", {
              type: "number",
              slotProps: { input: { endAdornment: <InputAdornment position="end">days</InputAdornment> }, htmlInput: { min: 1, max: 365 } },
            })}
          </Box>
        </Section>
        <Section
          title="Install the daily task"
          description="Saving here does not change Windows. Run this once on the shop PC in PowerShell opened as administrator (from the Momobucks-POS folder), and again after changing the folder, time or days. See scripts\backup\restore.md for restoring."
        >
          <Box
            sx={{
              display: "flex",
              alignItems: "flex-start",
              gap: 1,
              p: 1.5,
              bgcolor: brand.charcoal,
              color: brand.cream,
              borderRadius: "10px",
              fontFamily: "monospace",
              fontSize: 13,
            }}
          >
            <Box component="code" sx={{ flex: 1, wordBreak: "break-all" }}>
              {installCommand}
            </Box>
            <Button
              size="small"
              variant="outlined"
              startIcon={<Copy size={14} />}
              sx={{ color: brand.cream, borderColor: "rgba(251,246,238,0.4)", flexShrink: 0 }}
              onClick={() =>
                navigator.clipboard.writeText(installCommand).then(
                  () => setToast({ severity: "success", message: "Command copied" }),
                  () => setToast({ severity: "error", message: "Could not copy — select the text instead" }),
                )
              }
            >
              Copy
            </Button>
          </Box>
          {dirty("backup") ? (
            <Typography variant="body2" sx={{ color: "warning.main", mt: 1 }}>
              Save first — the command uses the saved values.
            </Typography>
          ) : null}
        </Section>
        {saveBar("backup")}
      </>
    ),
    printing: (
      <Box sx={{ display: "grid", justifyItems: "start", gap: 1.5 }}>
        <Printer size={36} color={brand.muted} aria-hidden />
        <Typography sx={{ fontWeight: 700 }}>Printers have their own page</Typography>
        <Typography variant="body2" sx={{ color: "text.secondary", maxWidth: 560 }}>
          Receipt and kitchen printers, the print bridge, kitchen tickets and the currency printed on receipts (currently “
          {view.printCurrencyLabel}”, kitchen tickets {view.kitchenTicketEnabled ? "on" : "off"}) are set up under Printers.
        </Typography>
        <Button component={Link} href="/admin/printers" variant="contained" startIcon={<Printer size={16} />}>
          Open printers
        </Button>
      </Box>
    ),
  };

  return (
    <Box sx={{ maxWidth: 960 }}>
      <PageHeader overline="Settings" title="Shop settings" description="Shop details, tax, invoices, security and backups for this branch." />

      <Paper variant="outlined" sx={{ borderRadius: "14px", overflow: "hidden" }}>
        <Tabs
          value={tab}
          onChange={(_, t: SettingsTab) => changeTab(t)}
          variant="scrollable"
          scrollButtons="auto"
          aria-label="Settings sections"
          sx={{ borderBottom: `1px solid ${brand.line}`, px: { xs: 1, md: 2 } }}
        >
          {(Object.keys(TAB_LABELS) as SettingsTab[]).map((t) => (
            <Tab
              key={t}
              value={t}
              id={`settings-tab-${t}`}
              aria-controls={`settings-panel-${t}`}
              label={dirty(t) ? `${TAB_LABELS[t]} •` : TAB_LABELS[t]}
              sx={{ textTransform: "none", fontWeight: 600 }}
            />
          ))}
        </Tabs>
        <Box role="tabpanel" id={`settings-panel-${tab}`} aria-labelledby={`settings-tab-${tab}`} sx={{ p: { xs: 2, md: 3.5 } }}>
          {panels[tab]}
        </Box>
      </Paper>

      <Snackbar
        open={toast !== null}
        autoHideDuration={toast?.severity === "error" ? 8000 : 4000}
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

function BackupStatusCard({ status, refreshing, onRefresh }: { status: BackupStatus; refreshing: boolean; onRefresh: () => void }) {
  const refresh = (
    <Button size="small" startIcon={refreshing ? <CircularProgress size={14} /> : <RefreshCw size={14} />} disabled={refreshing} onClick={onRefresh}>
      Refresh
    </Button>
  );
  if (status.state !== "ok") {
    const [severity, title, body]: ["info" | "warning" | "error", string, string] =
      status.state === "not_configured"
        ? ["info", "Not configured", "Choose a backup folder below, save, then install the daily task."]
        : status.state === "invalid_folder"
          ? ["error", "Folder path is not valid", `“${status.folder}” is not a full Windows path. Enter a folder like D:\\Momobucks\\Backups.`]
          : status.state === "missing"
            ? ["warning", "Folder missing", `${status.folder} does not exist or cannot be read. Create it, or check the drive is connected.`]
            : ["warning", "No backups yet", `Nothing in ${status.folder} yet. Install the daily task, or check backup.log there.`];
    return (
      <Alert severity={severity} action={refresh} sx={{ mb: 3.5 }}>
        <Typography sx={{ fontWeight: 700 }}>{title}</Typography>
        {body}
      </Alert>
    );
  }
  const ageDays = (new Date(status.checkedAt).getTime() - new Date(status.latest.modifiedAt).getTime()) / 86_400_000;
  return (
    <Paper variant="outlined" sx={{ borderRadius: "14px", p: 2.5, mb: 3.5, bgcolor: brand.cream }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mb: 1.5 }}>
        <Archive size={20} color={brand.red} aria-hidden />
        <Typography sx={{ fontWeight: 700, flex: 1 }}>Latest backup</Typography>
        {refresh}
      </Box>
      <Box sx={{ display: "grid", gap: 1.5, gridTemplateColumns: { xs: "1fr", sm: "2fr 1fr 1fr" } }}>
        <Box>
          <Typography variant="caption" sx={{ color: "text.secondary" }}>
            File
          </Typography>
          <Typography sx={{ fontFamily: "monospace", wordBreak: "break-all" }}>{status.latest.fileName}</Typography>
        </Box>
        <Box>
          <Typography variant="caption" sx={{ color: "text.secondary" }}>
            Made
          </Typography>
          <Typography>{dhakaDateTime(status.latest.modifiedAt)}</Typography>
        </Box>
        <Box>
          <Typography variant="caption" sx={{ color: "text.secondary" }}>
            Size
          </Typography>
          <Typography sx={{ fontVariantNumeric: "tabular-nums" }}>{fileSize(status.latest.size)}</Typography>
        </Box>
      </Box>
      <Typography variant="body2" sx={{ color: "text.secondary", mt: 1.5 }}>
        {status.count} backup{status.count === 1 ? "" : "s"} in {status.folder} · {fileSize(status.totalSize)} in total
      </Typography>
      {ageDays > 2 ? (
        <Alert severity="warning" sx={{ mt: 1.5 }}>
          The latest backup is {Math.floor(ageDays)} days old. Check that the daily task is installed and read backup.log in the folder.
        </Alert>
      ) : null}
    </Paper>
  );
}
