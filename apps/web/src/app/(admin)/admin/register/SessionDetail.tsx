"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import InputAdornment from "@mui/material/InputAdornment";
import TextField from "@mui/material/TextField";
import Link from "@mui/material/Link";
import Paper from "@mui/material/Paper";
import Skeleton from "@mui/material/Skeleton";
import Snackbar from "@mui/material/Snackbar";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Typography from "@mui/material/Typography";
import NextLink from "next/link";
import { ArrowLeft, Download, Lock, Pencil } from "lucide-react";
import LinkButton from "@/components/LinkButton";
import PageHeader from "@/components/admin/PageHeader";
import { formatBDT } from "@/lib/money";
import type { ReportTxn, SessionReport } from "@/server/register/report";
import { correctCountInput, REGISTER_TXN_TYPES, TXN_DIRECTION, TXN_LABEL, type RegisterTxnTypeKey } from "@/server/register/schemas";
import { correctCountAction } from "./actions";
import { brand } from "@/theme/theme";
import CloseShiftDialog, { DifferenceText } from "./CloseShiftDialog";
import { fmtDateTime, SessionStatusChip } from "./RegisterClient";

const NUM_SX = { fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" } as const;
const SECTION_SX = { p: { xs: 2, md: 3 }, borderRadius: "14px" } as const;

export const TYPE_SHORT: Record<RegisterTxnTypeKey, string> = {
  CASH_SALE: "Sale",
  CASH_REFUND: "Refund",
  CASH_EXPENSE: "Expense",
  CASH_PURCHASE: "Purchase",
  DEPOSIT: "Cash in",
  WITHDRAWAL: "Cash out",
};

export function SessionDetailSkeleton() {
  return (
    <Box sx={{ maxWidth: 1180 }} aria-busy="true" aria-label="Loading shift">
      <Skeleton variant="rounded" width={120} height={16} sx={{ mb: 1 }} />
      <Skeleton variant="rounded" width={300} height={40} sx={{ mb: 4 }} />
      <Skeleton variant="rounded" height={160} sx={{ mb: 3, borderRadius: "14px" }} />
      <Skeleton variant="rounded" height={300} sx={{ borderRadius: "14px" }} />
    </Box>
  );
}

/** Where a transaction came from, as a link when there is a page for it. */
export function TxnSource({ t, links = true }: { t: ReportTxn; links?: boolean }) {
  const link = (href: string, text: string) =>
    links ? (
      <Link component={NextLink} href={href} sx={{ fontWeight: 700 }}>
        {text}
      </Link>
    ) : (
      <b>{text}</b>
    );
  if (t.orderId && t.invoiceNo) {
    const href = `/admin/orders?preset=custom&from=${t.orderYmd}&to=${t.orderYmd}&search=${encodeURIComponent(t.invoiceNo)}`;
    return <>{link(href, t.invoiceNo)}{t.refundId ? ` · refund #${t.refundId}` : ""}</>;
  }
  if (t.purchaseId) return <>{`Purchase #${t.purchaseId}`}{t.supplierName ? ` · ${t.supplierName}` : ""}</>;
  if (t.expenseId) return <>{link("/admin/expenses", `Expense #${t.expenseId}`)}{t.expenseCategory ? ` · ${t.expenseCategory}` : ""}</>;
  return <>{t.note ?? "—"}</>;
}

export function Summary({ r }: { r: SessionReport }) {
  const line = (label: string, value: ReactNode, opts: { strong?: boolean; muted?: boolean } = {}) => (
    <Box sx={{ display: "flex", justifyContent: "space-between", gap: 2, py: 0.6 }}>
      <Typography sx={{ color: opts.muted ? "text.secondary" : "text.primary", fontWeight: opts.strong ? 800 : 500 }}>{label}</Typography>
      <Box sx={{ ...NUM_SX, fontWeight: opts.strong ? 800 : 600 }}>{value}</Box>
    </Box>
  );
  return (
    <Box>
      {line("Opening cash", formatBDT(r.openingBalance))}
      {REGISTER_TXN_TYPES.map((t) => (
        <Box key={t}>{line(`${TXN_DIRECTION[t] > 0 ? "+" : "−"} ${TXN_LABEL[t]}`, formatBDT(r.subtotals[t]), { muted: r.subtotals[t] === "0.00" })}</Box>
      ))}
      <Box sx={{ borderTop: 2, borderColor: "divider", my: 0.5 }} />
      {line(r.status === "OPEN" ? "Expected so far" : "Expected in drawer", formatBDT(r.expectedBalance), { strong: true })}
      {r.countedBalance !== null ? line("Counted", formatBDT(r.countedBalance), { strong: true }) : null}
      {r.difference !== null ? line("Difference", <DifferenceText value={r.difference} />, { strong: true }) : null}
    </Box>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box>
      <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
        {label}
      </Typography>
      <Box sx={{ fontWeight: 600 }}>{children}</Box>
    </Box>
  );
}

/** Fix a wrongly typed closing count of a closed day: new count + reason; the change is kept in the day's note. */
function CorrectCountDialog({ report: r, open, onClose, onDone }: { report: SessionReport; open: boolean; onClose: () => void; onDone: () => void }) {
  const [counted, setCounted] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const submit = () => {
    setError(undefined);
    const input = { sessionId: r.id, countedBalance: counted, reason };
    const parsed = correctCountInput.safeParse(input);
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    start(async () => {
      const res = await correctCountAction(input);
      if (res.ok) {
        setCounted("");
        setReason("");
        onDone();
      } else setError(res.fieldErrors ? Object.values(res.fieldErrors)[0] : res.error);
    });
  };
  return (
    <Dialog open={open} onClose={pending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="correct-count-title">
      <DialogTitle id="correct-count-title" sx={{ fontWeight: 700 }}>
        Correct the counted cash
      </DialogTitle>
      <DialogContent sx={{ display: "grid", gap: 2, pt: "8px !important" }}>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          Expected was <b>{formatBDT(r.expectedBalance)}</b> and <b>{r.countedBalance ? formatBDT(r.countedBalance) : "—"}</b> was counted. Type the right count; the difference is worked out again. The old and new counts are kept in the day&apos;s note.
        </Typography>
        {error ? <Alert severity="error">{error}</Alert> : null}
        <TextField
          label="Correct counted cash"
          value={counted}
          onChange={(e) => setCounted(e.target.value.replace(/[^\d.]/g, ""))}
          autoFocus
          disabled={pending}
          slotProps={{ input: { startAdornment: <InputAdornment position="start">৳</InputAdornment> }, htmlInput: { inputMode: "decimal", maxLength: 13 } }}
        />
        <TextField label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} disabled={pending} placeholder="e.g. typed 5000 instead of 500" slotProps={{ htmlInput: { maxLength: 300 } }} />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button variant="contained" onClick={submit} disabled={pending}>
          {pending ? "Saving…" : "Save correction"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** One shift's cash report; a manager can close an open shift on the cashier's behalf. */
export default function SessionDetail({ report: r }: { report: SessionReport }) {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  return (
    <Box sx={{ maxWidth: 1180 }}>
      <LinkButton href="/admin/register" size="small" startIcon={<ArrowLeft size={16} />} sx={{ mb: 1 }}>
        Daily cash
      </LinkButton>
      <PageHeader
        overline={`Day #${r.id}`}
        title={`${r.registerName} · ${r.cashierName}`}
        actions={
          <>
            <Button href={`/api/register/${r.id}/pdf`} download variant="outlined" startIcon={<Download size={18} />}>
              Download PDF
            </Button>
            {r.status === "OPEN" ? (
              <Button variant="contained" startIcon={<Lock size={18} />} onClick={() => setClosing(true)}>
                End day
              </Button>
            ) : (
              <Button variant="outlined" startIcon={<Pencil size={18} />} onClick={() => setCorrecting(true)}>
                Correct count
              </Button>
            )}
          </>
        }
      />

      {r.expectedMismatch ? (
        <Alert severity="error" sx={{ mb: 2, borderRadius: "14px" }}>
          The transactions of this closed shift no longer add up to the expected cash stored at close. Ask for help — the day&apos;s transactions were changed after it was closed.
        </Alert>
      ) : null}

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "minmax(0, 1fr) 340px" }, gap: 3, alignItems: "start" }}>
        <Paper variant="outlined" sx={{ ...SECTION_SX, minWidth: 0 }}>
          <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))", gap: 2, mb: 3 }}>
            <Fact label="Status">
              <SessionStatusChip status={r.status} />
            </Fact>
            <Fact label="Opened">{fmtDateTime(r.openedAt)}</Fact>
            <Fact label="Closed">{r.closedAt ? `${fmtDateTime(r.closedAt)}${r.closedByName ? ` by ${r.closedByName}` : ""}` : "—"}</Fact>
            <Fact label="Cash in / out">
              <Box component="span" sx={NUM_SX}>
                +{formatBDT(r.totalIn)} / −{formatBDT(r.totalOut)}
              </Box>
            </Fact>
          </Box>
          {r.note ? (
            <Alert severity="info" icon={false} sx={{ mb: 2, borderRadius: "12px" }}>
              <b>Note:</b> <span style={{ whiteSpace: "pre-line" }}>{r.note}</span>
            </Alert>
          ) : null}
          <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
            Transactions
          </Typography>
          {r.transactions.length === 0 ? (
            <Typography sx={{ color: "text.secondary", py: 3, textAlign: "center" }}>No cash moved on this shift yet.</Typography>
          ) : (
            <Box sx={{ overflowX: "auto" }}>
              <Table size="small" aria-label="Transactions">
                <TableHead>
                  <TableRow>
                    <TableCell>Time</TableCell>
                    <TableCell>Type</TableCell>
                    <TableCell>Details</TableCell>
                    <TableCell sx={{ display: { xs: "none", md: "table-cell" } }}>By</TableCell>
                    <TableCell align="right">Amount</TableCell>
                    <TableCell align="right">Balance</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {r.transactions.map((t) => (
                    <TableRow key={t.id}>
                      <TableCell sx={NUM_SX}>{fmtDateTime(t.createdAt)}</TableCell>
                      <TableCell sx={{ fontWeight: 700, whiteSpace: "nowrap" }}>{TYPE_SHORT[t.type]}</TableCell>
                      <TableCell>
                        <TxnSource t={t} />
                      </TableCell>
                      <TableCell sx={{ display: { xs: "none", md: "table-cell" } }}>{t.userName}</TableCell>
                      <TableCell align="right" sx={{ ...NUM_SX, fontWeight: 700, color: t.signedAmount.startsWith("-") ? brand.redDark : "#2E6B2A" }}>
                        {t.signedAmount.startsWith("-") ? "−" : "+"}
                        {formatBDT(t.amount)}
                      </TableCell>
                      <TableCell align="right" sx={NUM_SX}>
                        {formatBDT(t.runningBalance)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          )}
        </Paper>
        <Paper variant="outlined" sx={{ ...SECTION_SX, minWidth: 0 }}>
          <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
            Cash summary
          </Typography>
          <Summary r={r} />
        </Paper>
      </Box>

      <CorrectCountDialog
        report={r}
        open={correcting}
        onClose={() => setCorrecting(false)}
        onDone={() => {
          setCorrecting(false);
          setToast("Count corrected");
          router.refresh();
        }}
      />
      <CloseShiftDialog
        open={closing}
        session={{ id: r.id, registerName: r.registerName, userName: r.cashierName, openedAt: r.openedAt }}
        expectedBalance={r.expectedBalance}
        pdfHref={(id) => `/api/register/${id}/pdf`}
        onClose={() => {
          setClosing(false);
          router.refresh();
        }}
        onClosed={() => setToast("Day closed")}
      />
      <Snackbar open={toast !== null} autoHideDuration={3500} onClose={() => setToast(null)} anchorOrigin={{ vertical: "bottom", horizontal: "center" }}>
        {toast ? (
          <Alert variant="filled" severity="success" onClose={() => setToast(null)} sx={{ borderRadius: "14px", fontWeight: 600, bgcolor: brand.charcoal, color: brand.cream }}>
            {toast}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Box>
  );
}
