"use client";

import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Typography from "@mui/material/Typography";
import { Printer, RotateCcw } from "lucide-react";
import type { PrintTask } from "./use-printing";

/**
 * "Print failed — Retry / Print anyway / Close". Shown over whatever
 * printed; the sale (or order) is already saved, so closing loses nothing.
 */
export default function PrintFailedDialog({
  task,
  what,
  note,
}: {
  task: PrintTask;
  /** e.g. "The receipt", "The bill". */
  what: string;
  /** Reassurance under the error, e.g. "The payment is saved." */
  note?: string;
}) {
  return (
    <Dialog
      open={task.failedOpen}
      onClose={task.dismiss}
      maxWidth="xs"
      fullWidth
      slotProps={{ paper: { sx: { borderRadius: "20px" } } }}
    >
      <DialogTitle sx={{ fontFamily: "var(--font-display), Georgia, serif", fontSize: 24 }}>Print failed</DialogTitle>
      <DialogContent>
        <Typography sx={{ fontWeight: 700 }}>{what} didn&apos;t print.</Typography>
        <Typography variant="body2" role="alert" sx={{ mt: 0.5, color: "error.main", fontWeight: 600 }}>
          {task.error ?? "Unknown error"}
        </Typography>
        {note ? (
          <Typography variant="body2" sx={{ mt: 1.5, color: "text.secondary" }}>
            {note}
          </Typography>
        ) : null}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5, gap: 1, flexWrap: "wrap" }}>
        <Button onClick={task.dismiss} sx={{ minHeight: 44 }}>
          Close
        </Button>
        {task.printAnyway ? (
          <Button variant="outlined" onClick={task.printAnyway} startIcon={<Printer size={18} />} sx={{ minHeight: 44 }}>
            Print anyway
          </Button>
        ) : null}
        <Button autoFocus variant="contained" onClick={task.retry} startIcon={<RotateCcw size={18} />} sx={{ minHeight: 44 }}>
          Retry
        </Button>
      </DialogActions>
    </Dialog>
  );
}
