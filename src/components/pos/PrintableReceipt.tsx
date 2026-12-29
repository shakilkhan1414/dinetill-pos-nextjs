"use client";

import type { ReactNode } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import CircularProgress from "@mui/material/CircularProgress";
import { Printer } from "lucide-react";
import { htmlFontSizeMm, layout, type LaidOutLine, type Line } from "@/lib/receipt";
import { ui } from "@/theme/tokens";

const MONO = 'ui-monospace, "Cascadia Mono", "Segoe UI Mono", Menlo, Consolas, monospace';

/** Paper used until a printer is configured (80mm, 48 columns). */
export const DEFAULT_PAPER = { paperWidthMm: 80, charsPerLine: 48 };
export type Paper = typeof DEFAULT_PAPER;

/** One laid-out line, exactly as it prints (same columns). */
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
        <img src={line.src} alt="" style={{ display: "block", margin: "0 auto", maxWidth: "50%", maxHeight: "11mm", objectFit: "contain" }} />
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

/** On-screen paper preview (white in both colour modes, like the paper) at the printer's width and columns. */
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
        boxShadow: ui.shadowMd,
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
    >
      <DialogTitle id="receipt-preview-title">{title}</DialogTitle>
      <DialogContent sx={{ bgcolor: ui.sunken, "&&": { pt: 2.5, pb: 2.5 } }}>{rows ? <ReceiptPaper rows={rows} label={title} paper={paper} /> : null}</DialogContent>
      <DialogActions sx={{ pt: 2 }}>
        {extraActions}
        <Button onClick={onClose}>
          Close
        </Button>
        {onPrint ? (
          <Button
            variant="contained"
            onClick={onPrint}
            disabled={printing}
            startIcon={printing ? <CircularProgress size={16} sx={{ color: "inherit" }} /> : <Printer size={18} />}
          >
            {printing ? "Printing…" : printLabel}
          </Button>
        ) : null}
      </DialogActions>
    </Dialog>
  );
}
