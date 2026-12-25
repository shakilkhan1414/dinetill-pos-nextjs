"use client";

import DateField from "@/components/ui/DateField";
import { useEffect, useId, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormHelperText from "@mui/material/FormHelperText";
import InputAdornment from "@mui/material/InputAdornment";
import MenuItem from "@mui/material/MenuItem";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { FileText, Paperclip, Trash2 } from "lucide-react";
import { paymentLabel } from "@/components/dashboard/chart-utils";
import { newIdempotencyKey } from "@/components/pos/cart-store";
import type { ActionResult } from "@/server/action";
import type { ExpenseCategoryRow } from "@/server/expenses/categories";
import type { ExpenseView } from "@/server/expenses/expenses";
import { EXPENSE_PAYMENT_METHODS, expenseFormInput } from "@/server/expenses/schemas";
import { brand } from "@/theme/theme";
import { createExpenseAction, updateExpenseAction } from "./actions";

type FormIn = z.input<typeof expenseFormInput>;
type FormOut = z.output<typeof expenseFormInput>;
const FIELDS = ["categoryId", "amount", "date", "paymentMethod", "paidFromRegister", "note", "attachment"] as const;

export const RECEIPT_ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";
const RECEIPT_MAX_BYTES = 5 * 1024 * 1024;
const RECEIPT_ERROR = "Receipt must be a JPG, PNG, WebP or PDF up to 5 MB";

export const isPdfUrl = (url: string) => url.toLowerCase().endsWith(".pdf");

type ReceiptValue = { file: File | null; remove: boolean };

/** Receipt picker: image preview or a PDF chip; the server re-checks type (magic bytes) and size. */
function ReceiptField({
  currentUrl,
  value,
  onChange,
  error,
  disabled,
}: {
  currentUrl: string | null;
  value: ReceiptValue;
  onChange: (v: ReceiptValue) => void;
  error?: string;
  disabled?: boolean;
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const isImageFile = !!value.file && value.file.type.startsWith("image/");
  const objectUrl = useMemo(() => (value.file && isImageFile ? URL.createObjectURL(value.file) : null), [value.file, isImageFile]);
  useEffect(() => () => {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }, [objectUrl]);

  const current = value.remove ? null : currentUrl;
  const has = !!value.file || !!current;
  const shownError = localError ?? error;

  function pick(file: File | undefined) {
    if (!file) return;
    if (!RECEIPT_ACCEPT.split(",").includes(file.type) || file.size === 0 || file.size > RECEIPT_MAX_BYTES) {
      setLocalError(RECEIPT_ERROR);
      return;
    }
    setLocalError(null);
    onChange({ file, remove: false });
  }

  let preview: ReactNode = <Paperclip size={22} aria-hidden />;
  if (objectUrl) {
    // eslint-disable-next-line @next/next/no-img-element -- blob: preview
    preview = <img src={objectUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />;
  } else if (value.file) {
    preview = <FileText size={26} aria-hidden />;
  } else if (current && !isPdfUrl(current)) {
    // eslint-disable-next-line @next/next/no-img-element -- private /media receipt
    preview = <img src={current} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />;
  } else if (current) {
    preview = <FileText size={26} aria-hidden />;
  }

  return (
    <Box>
      <Typography component="label" htmlFor={inputId} sx={{ display: "block", fontWeight: 600, fontSize: 14, mb: 1 }}>
        Receipt
      </Typography>
      <Box sx={{ display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap" }}>
        <Box
          sx={{
            width: 72,
            height: 72,
            flexShrink: 0,
            borderRadius: "14px",
            border: `1px dashed ${shownError ? brand.red : brand.line}`,
            bgcolor: brand.creamDeep,
            display: "grid",
            placeItems: "center",
            overflow: "hidden",
            color: "text.secondary",
          }}
        >
          {preview}
        </Box>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1, alignItems: "flex-start", minWidth: 0 }}>
          {value.file ? (
            <Chip size="small" icon={<FileText size={14} />} label={value.file.name} sx={{ maxWidth: 260 }} />
          ) : current ? (
            <Chip
              size="small"
              icon={<FileText size={14} />}
              label={isPdfUrl(current) ? "PDF receipt — open" : "Image receipt — open"}
              component="a"
              href={current}
              target="_blank"
              rel="noopener"
              clickable
            />
          ) : null}
          <Box sx={{ display: "flex", gap: 1 }}>
            <input
              ref={inputRef}
              id={inputId}
              type="file"
              accept={RECEIPT_ACCEPT}
              hidden
              disabled={disabled}
              onChange={(e) => {
                pick(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <Button size="small" variant="outlined" disabled={disabled} startIcon={<Paperclip size={16} />} onClick={() => inputRef.current?.click()}>
              {has ? "Replace" : "Attach receipt"}
            </Button>
            {has ? (
              <Button
                size="small"
                color="inherit"
                disabled={disabled}
                startIcon={<Trash2 size={16} />}
                onClick={() => {
                  setLocalError(null);
                  onChange({ file: null, remove: currentUrl !== null });
                }}
              >
                Remove
              </Button>
            ) : null}
          </Box>
        </Box>
      </Box>
      <FormHelperText error={!!shownError} sx={{ mx: 0 }}>
        {shownError ?? "Photo or PDF of the bill, up to 5 MB (optional)."}
      </FormHelperText>
    </Box>
  );
}

export type ExpenseFormProps = {
  editing: ExpenseView | null;
  categories: ExpenseCategoryRow[];
  openShift: { id: number; registerName: string } | null;
  today: string;
  onClose: () => void;
  onSaved: (row: ExpenseView, created: boolean) => void;
};

/** Add / edit expense dialog. A new expense keeps one idempotency key for the dialog's life, so a retry never doubles it. */
export default function ExpenseForm({ editing, categories, openShift, today, onClose, onSaved }: ExpenseFormProps) {
  const [pending, startTransition] = useTransition();
  const [formError, setFormError] = useState<string>();
  const [idempotencyKey] = useState(() => newIdempotencyKey());
  const [receipt, setReceipt] = useState<ReceiptValue>({ file: null, remove: false });
  const [receiptError, setReceiptError] = useState<string>();
  const locked = editing?.locked ?? false;
  const bookedHere = !!editing?.register?.mine;
  const closedShift = editing?.register?.status === "CLOSED";

  const {
    register,
    control,
    handleSubmit,
    setError,
    setValue,
    formState: { errors },
  } = useForm<FormIn, unknown, FormOut>({
    resolver: zodResolver(expenseFormInput),
    defaultValues: editing
      ? {
          categoryId: editing.categoryId,
          amount: editing.amount,
          date: editing.date,
          paymentMethod: editing.paymentMethod,
          paidFromRegister: editing.paidFromRegister,
          note: editing.note ?? "",
        }
      : { categoryId: undefined as unknown as number, amount: "", date: today, paymentMethod: "CASH", paidFromRegister: openShift !== null, note: "" },
  });
  const method = useWatch({ control, name: "paymentMethod" });
  // Only cash comes out of the drawer.
  useEffect(() => {
    if (method !== "CASH") setValue("paidFromRegister", false);
  }, [method, setValue]);

  // Active categories, plus the expense's own one even if it was deactivated since.
  const options = categories.filter((c) => c.isActive || c.id === editing?.categoryId);
  const canUseRegister = method === "CASH" && (openShift !== null || bookedHere);

  const submit = handleSubmit((data) => {
    setFormError(undefined);
    setReceiptError(undefined);
    const fd = new FormData();
    if (editing) fd.set("id", String(editing.id));
    else fd.set("idempotencyKey", idempotencyKey);
    fd.set("categoryId", String(data.categoryId));
    fd.set("amount", data.amount);
    fd.set("date", data.date);
    fd.set("paymentMethod", data.paymentMethod);
    fd.set("paidFromRegister", String(data.paidFromRegister));
    fd.set("note", data.note ?? "");
    if (receipt.file) fd.set("receipt", receipt.file);
    else if (receipt.remove) fd.set("removeReceipt", "true");
    startTransition(async () => {
      let result: ActionResult<ExpenseView>;
      try {
        result = editing ? await updateExpenseAction(fd) : await createExpenseAction(fd);
      } catch {
        result = { ok: false, error: "Could not reach the server. Please try again." };
      }
      if (result.ok) return onSaved(result.data, !editing);
      const fe = result.fieldErrors ?? {};
      for (const f of FIELDS) if (fe[f] && f !== "attachment") setError(f, { message: fe[f] });
      if (fe.attachment) setReceiptError(fe.attachment);
      if (!FIELDS.some((f) => fe[f])) setFormError(result.error);
    });
  });

  return (
    <Dialog open onClose={pending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="expense-dialog-title">
      <Box component="form" noValidate onSubmit={submit}>
        <DialogTitle id="expense-dialog-title" sx={{ fontWeight: 700 }}>
          {editing ? `Edit expense #${editing.id}` : "Add expense"}
        </DialogTitle>
        <DialogContent sx={{ display: "grid", gap: 2.5, pt: "8px !important" }}>
          {formError ? <Alert severity="error">{formError}</Alert> : null}
          {locked ? (
            <Alert severity="info">
              Paid from {editing?.register?.status === "CLOSED" ? "a closed shift" : `${editing?.register?.cashierName}'s open shift`} — the
              amount{closedShift ? ", date" : ""} and register payment can&apos;t change. To correct the cash, record a register deposit.
            </Alert>
          ) : null}
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 2 }}>
            <Controller
              control={control}
              name="categoryId"
              render={({ field }) => (
                <TextField
                  select
                  label="Category"
                  autoFocus={!editing}
                  disabled={pending}
                  value={field.value ?? ""}
                  onChange={(e) => field.onChange(e.target.value === "" ? undefined : Number(e.target.value))}
                  onBlur={field.onBlur}
                  error={!!errors.categoryId}
                  helperText={errors.categoryId?.message}
                >
                  {options.map((c) => (
                    <MenuItem key={c.id} value={c.id}>
                      {c.name}
                      {c.isActive ? "" : " (inactive)"}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            />
            <TextField
              label="Amount"
              disabled={pending || locked}
              error={!!errors.amount}
              helperText={errors.amount?.message}
              slotProps={{
                htmlInput: { inputMode: "decimal", maxLength: 14 },
                input: { startAdornment: <InputAdornment position="start">৳</InputAdornment> },
              }}
              {...register("amount")}
            />
            <Controller
              control={control}
              name="date"
              render={({ field }) => (
                <DateField
                  label="Date"
                  max={today}
                  disabled={pending || closedShift}
                  error={!!errors.date}
                  helperText={errors.date?.message}
                  value={field.value ?? ""}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                />
              )}
            />
            <Controller
              control={control}
              name="paymentMethod"
              render={({ field }) => (
                <TextField
                  select
                  label="Paid by"
                  disabled={pending || (locked && editing?.paidFromRegister)}
                  value={field.value}
                  onChange={(e) => {
                    field.onChange(e.target.value);
                    if (e.target.value !== "CASH") setValue("paidFromRegister", false);
                  }}
                  error={!!errors.paymentMethod}
                  helperText={errors.paymentMethod?.message}
                >
                  {EXPENSE_PAYMENT_METHODS.map((m) => (
                    <MenuItem key={m} value={m}>
                      {paymentLabel(m)}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            />
          </Box>
          {openShift !== null || bookedHere ? (
            <Controller
              control={control}
              name="paidFromRegister"
              render={({ field }) => (
                <Box>
                  <FormControlLabel
                    control={
                      <Switch
                        checked={!!field.value}
                        onChange={(_, v) => field.onChange(v)}
                        disabled={pending || locked || (!field.value && !canUseRegister)}
                      />
                    }
                    label="Paid from the cash register"
                  />
                  <FormHelperText error={!!errors.paidFromRegister} sx={{ mx: 0, mt: -0.5 }}>
                    {errors.paidFromRegister?.message ??
                      (method !== "CASH"
                        ? "Only cash can come out of the register."
                        : bookedHere || openShift
                          ? `Taken from your open shift${openShift ? ` on ${openShift.registerName}` : ""}; it lowers the cash expected at close.`
                          : "Open your shift on the POS first to pay from the register.")}
                  </FormHelperText>
                </Box>
              )}
            />
          ) : null}
          <TextField
            label="Note"
            multiline
            minRows={2}
            disabled={pending}
            error={!!errors.note}
            helperText={errors.note?.message ?? "e.g. bill number, who was paid"}
            slotProps={{ htmlInput: { maxLength: 2000 } }}
            {...register("note")}
          />
          <ReceiptField
            currentUrl={editing?.attachment ?? null}
            value={receipt}
            onChange={(v) => {
              setReceiptError(undefined);
              setReceipt(v);
            }}
            error={receiptError}
            disabled={pending}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={onClose} disabled={pending} color="inherit">
            Cancel
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={pending}
            startIcon={pending ? <CircularProgress size={16} color="inherit" /> : undefined}
          >
            {editing ? "Save changes" : "Add expense"}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
