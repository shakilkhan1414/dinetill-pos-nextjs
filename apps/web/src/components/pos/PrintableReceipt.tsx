"use client";

import type { ReactNode } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import CircularProgress from "@mui/material/CircularProgress";
import Typography from "@mui/material/Typography";
import { Printer } from "lucide-react";
import { htmlFontSizeMm, layout, type LaidOutLine, type Line } from "@momobucks/receipt";
import { brand } from "@/theme/theme";
import { RECEIPT_LOGO_URL } from "@/lib/print/logo";

const MONO = 'ui-monospace, "Cascadia Mono", "Segoe UI Mono", Menlo, Consolas, monospace';

/** Paper used until a printer is configured (the seeded browser printer: 80mm, 48 columns). */
export const DEFAULT_PAPER = { paperWidthMm: 80, charsPerLine: 48 };
export type Paper = typeof DEFAULT_PAPER;

/** One laid-out line, exactly as the thermal printer prints it (same columns, keeps ৳). */
function Out({ line }: { line: LaidOutLine }) {
  if ("text" in line) {
    return (
      <div
        style={{
          whiteSpace: "pre",
          overflow: "hidden",
          textAlign: line.align,
          fontWeight: line.bold ? 800 : undefined,
          fontSize: line.size === "double" ? "2em" : undefined,
          lineHeight: line.size === "double" ? 1.15 : undefined,
        }}
      >
        {line.text || "\u00a0"}
      </div>
    );
  }
  if (line.kind === "feed") return <div aria-hidden style={{ height: `${1.35 * line.lines}em` }} />;
  if (line.kind === "logo") {
    return (
      <div style={{ display: "flex", justifyContent: "center", marginBottom: "1mm" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={RECEIPT_LOGO_URL} alt="" style={{ display: "block", margin: "0 auto", maxWidth: "50%", maxHeight: "11mm", objectFit: "contain" }} />
      </div>
    );
  }
  if (line.kind === "cut") return <div aria-hidden style={{ borderTop: "1px dashed #999", margin: "8px 0" }} />;
  return null;
}

function Rows({ rows, paper }: { rows: Line[]; paper: Paper }) {
  return (
    <>
      {layout(rows, paper.charsPerLine).map((l, i) => (
        <Out key={i} line={l} />
      ))}
    </>
  );
}

/** On-screen paper preview at the printer's width and columns. */
export function ReceiptPaper({ rows, label, paper = DEFAULT_PAPER }: { rows: Line[]; label: string; paper?: Paper }) {
  return (
    <Box
      role="document"
      aria-label={label}
      sx={{
        width: `${paper.paperWidthMm}mm`,
        maxWidth: "100%",
        boxSizing: "border-box",
        mx: "auto",
        px: "2mm",
        py: "5mm",
        bgcolor: "#fff",
        color: "#111",
        fontFamily: MONO,
        fontSize: `${htmlFontSizeMm(paper.paperWidthMm, paper.charsPerLine)}mm`,
        lineHeight: 1.35,
        fontVariantNumeric: "tabular-nums",
        boxShadow: "0 1px 2px rgba(43,37,35,0.08), 0 12px 30px rgba(43,37,35,0.14)",
        borderRadius: "4px",
      }}
    >
      <Rows rows={rows} paper={paper} />
    </Box>
  );
}

/** Preview dialog shared by BillPreview and ReceiptPreview; Print goes through the POS print orchestrator. */
export function ReceiptDialog({
  open,
  title,
  rows,
  onClose,
  onPrint,
  printing = false,
  printLabel = "Print",
  extraActions,
  paper = DEFAULT_PAPER,
}: {
  open: boolean;
  title: string;
  rows: Line[] | null;
  onClose: () => void;
  /** Omitted: no Print button. */
  onPrint?: () => void;
  printing?: boolean;
  printLabel?: string;
  extraActions?: ReactNode;
  paper?: Paper;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="xs"
      fullWidth
      aria-labelledby="receipt-preview-title"
      slotProps={{ paper: { sx: { borderRadius: "22px", bgcolor: brand.creamDeep } } }}
    >
      <Typography
        id="receipt-preview-title"
        component="h2"
        sx={{ px: 3, pt: 2.5, fontFamily: "var(--font-display), Georgia, serif", fontSize: 22, fontWeight: 600 }}
      >
        {title}
      </Typography>
      <DialogContent sx={{ py: 2 }}>{rows ? <ReceiptPaper rows={rows} label={title} paper={paper} /> : null}</DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
        {extraActions}
        <Button onClick={onClose} sx={{ minHeight: 44 }}>
          Close
        </Button>
        {onPrint ? (
          <Button
            variant="contained"
            onClick={onPrint}
            disabled={printing}
            startIcon={printing ? <CircularProgress size={16} sx={{ color: "inherit" }} /> : <Printer size={18} />}
            sx={{ minHeight: 44, px: 2.5 }}
          >
            {printing ? "Printing…" : printLabel}
          </Button>
        ) : null}
      </DialogActions>
    </Dialog>
  );
}
