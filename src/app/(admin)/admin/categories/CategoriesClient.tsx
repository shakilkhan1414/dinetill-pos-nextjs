"use client";

import { useMemo, useState, useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { motion, useReducedMotion } from "framer-motion";
import type { ColumnDef } from "@tanstack/react-table";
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
import IconButton from "@mui/material/IconButton";
import Snackbar from "@mui/material/Snackbar";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { ArrowDown, ArrowUp, Eye, EyeOff, Pencil, Plus, Tags, Trash2 } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import DataTable from "@/components/admin/DataTable";
import ImageField, { EMPTY_IMAGE, type ImageValue } from "@/components/admin/ImageField";
import PageHeader from "@/components/admin/PageHeader";
import { AppMark } from "@/components/brand/Logo";
import type { ActionResult } from "@/server/action";
import type { CategoryRow } from "@/server/catalog/categories";
import { categoryInput } from "@/server/catalog/schemas";
import { brand } from "@/theme/theme";
import {
  createCategoryAction,
  deleteCategoryAction,
  reorderCategoriesAction,
  toggleCategoryAction,
  updateCategoryAction,
} from "./actions";

const formSchema = categoryInput.omit({ image: true });
type FormIn = z.input<typeof formSchema>;
type FormOut = z.output<typeof formSchema>;
type Toast = { severity: "success" | "error"; message: string };

const FORM_FIELDS = ["name", "countsPieces", "isActive", "sortOrder"] as const;

function Thumb({ src, name }: { src: string | null; name: string }) {
  return (
    <Box
      sx={{
        width: 44,
        height: 44,
        borderRadius: "12px",
        overflow: "hidden",
        bgcolor: brand.creamDeep,
        display: "grid",
        placeItems: "center",
        flexShrink: 0,
      }}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- served by /media with long cache headers
        <img src={src} alt={name} width={44} height={44} style={{ objectFit: "cover" }} loading="lazy" />
      ) : (
        <Tags size={18} color={brand.muted} aria-hidden />
      )}
    </Box>
  );
}

function CategoryDialog({
  open,
  editing,
  nextSortOrder,
  onClose,
  onSaved,
}: {
  open: boolean;
  editing: CategoryRow | null;
  nextSortOrder: number;
  onClose: () => void;
  onSaved: (row: CategoryRow, created: boolean) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [image, setImage] = useState<ImageValue>(EMPTY_IMAGE);
  const [imageError, setImageError] = useState<string>();
  const [formError, setFormError] = useState<string>();

  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<FormIn, unknown, FormOut>({
    resolver: zodResolver(formSchema),
    defaultValues: editing
      ? { name: editing.name, countsPieces: editing.countsPieces, isActive: editing.isActive, sortOrder: editing.sortOrder }
      : { name: "", countsPieces: false, isActive: true, sortOrder: nextSortOrder },
  });

  const submit = handleSubmit((data) => {
    setFormError(undefined);
    setImageError(undefined);
    const fd = new FormData();
    if (editing) fd.set("id", String(editing.id));
    fd.set("name", data.name);
    fd.set("countsPieces", String(data.countsPieces));
    fd.set("isActive", String(data.isActive));
    fd.set("sortOrder", String(data.sortOrder));
    if (image.file) fd.set("image", image.file);
    else if (image.remove) fd.set("removeImage", "true");

    startTransition(async () => {
      let result: ActionResult<CategoryRow>;
      try {
        result = editing ? await updateCategoryAction(fd) : await createCategoryAction(fd);
      } catch {
        result = { ok: false, error: "Could not reach the server. Please try again." };
      }
      if (result.ok) {
        onSaved(result.data, !editing);
        return;
      }
      const fe = result.fieldErrors ?? {};
      for (const f of FORM_FIELDS) if (fe[f]) setError(f, { message: fe[f] });
      if (fe.image) setImageError(fe.image);
      if (!FORM_FIELDS.some((f) => fe[f]) && !fe.image) setFormError(result.error);
    });
  });

  return (
    <Dialog open={open} onClose={pending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="category-dialog-title">
      <Box component="form" noValidate onSubmit={submit}>
        <DialogTitle id="category-dialog-title" sx={{ fontWeight: 700 }}>
          {editing ? "Edit category" : "Add category"}
        </DialogTitle>
        <DialogContent sx={{ display: "grid", gap: 2.5, pt: "8px !important" }}>
          {formError ? <Alert severity="error">{formError}</Alert> : null}
          <TextField
            label="Name"
            autoFocus
            fullWidth
            disabled={pending}
            error={!!errors.name}
            helperText={errors.name?.message ?? "2–60 characters, e.g. Burgers"}
            slotProps={{ htmlInput: { maxLength: 60 } }}
            {...register("name")}
          />
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 3 }}>
            <Controller
              control={control}
              name="countsPieces"
              render={({ field }) => (
                <FormControlLabel
                  control={<Switch checked={!!field.value} onChange={(_, v) => field.onChange(v)} disabled={pending} />}
                  label="Count pieces sold (wings, nuggets, burgers)"
                />
              )}
            />
            <Controller
              control={control}
              name="isActive"
              render={({ field }) => (
                <FormControlLabel
                  control={<Switch checked={!!field.value} onChange={(_, v) => field.onChange(v)} disabled={pending} />}
                  label="Active (shown in POS)"
                />
              )}
            />
          </Box>
          <TextField
            label="Sort order"
            type="number"
            disabled={pending}
            error={!!errors.sortOrder}
            helperText={errors.sortOrder?.message ?? "Lower numbers come first"}
            sx={{ maxWidth: 200 }}
            slotProps={{ htmlInput: { min: 0, max: 9999, step: 1 } }}
            {...register("sortOrder", { valueAsNumber: true })}
          />
          <ImageField
            currentUrl={editing?.image ?? null}
            value={image}
            onChange={(v) => {
              setImageError(undefined);
              setImage(v);
            }}
            error={imageError}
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
            {editing ? "Save changes" : "Add category"}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

function EmptyState({ onAdd }: { onAdd: () => void }) {
  const reduce = useReducedMotion();
  return (
    <motion.div initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
      <Box sx={{ display: "grid", justifyItems: "center", gap: 1.5 }}>
        <AppMark size={64} />
        <Typography sx={{ fontWeight: 700 }}>No categories yet — add your first one</Typography>
        <Typography sx={{ color: "text.secondary", maxWidth: 380 }}>
          Categories group your menu on the POS, e.g. Burgers, Fried Chicken, Pizza and Drinks.
        </Typography>
        <Button variant="contained" startIcon={<Plus size={18} />} onClick={onAdd} sx={{ mt: 1 }}>
          Add category
        </Button>
      </Box>
    </motion.div>
  );
}

export default function CategoriesClient({ rows }: { rows: CategoryRow[] }) {
  const [dialog, setDialog] = useState<{ open: boolean; editing: CategoryRow | null; key: number }>({
    open: false,
    editing: null,
    key: 0,
  });
  const [toDelete, setToDelete] = useState<CategoryRow | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [busy, startBusy] = useTransition();

  const nextSortOrder = rows.length ? Math.min(9999, Math.max(...rows.map((r) => r.sortOrder)) + 10) : 0;
  const openDialog = (editing: CategoryRow | null) => setDialog((d) => ({ open: true, editing, key: d.key + 1 }));

  const run = <T,>(action: () => Promise<ActionResult<T>>, success: string, after?: () => void) =>
    startBusy(async () => {
      let result: ActionResult<T>;
      try {
        result = await action();
      } catch {
        result = { ok: false, error: "Could not reach the server. Please try again." };
      }
      setToast(result.ok ? { severity: "success", message: success } : { severity: "error", message: result.error });
      after?.();
    });

  const columns = useMemo<ColumnDef<CategoryRow>[]>(() => {
    const move = (index: number, delta: -1 | 1) => {
      const ids = rows.map((r) => r.id);
      const [moved] = ids.splice(index, 1);
      ids.splice(index + delta, 0, moved);
      run(() => reorderCategoriesAction({ ids }), "Order updated");
    };
    return [
      {
        id: "image",
        header: "",
        meta: { width: 64 },
        cell: ({ row }) => <Thumb src={row.original.image} name={row.original.name} />,
      },
      {
        accessorKey: "name",
        header: "Name",
        cell: ({ row }) => (
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontWeight: 700 }}>{row.original.name}</Typography>
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              /{row.original.slug}
            </Typography>
          </Box>
        ),
      },
      {
        accessorKey: "countsPieces",
        header: "Type",
        meta: { hideOnMobile: true },
        cell: ({ getValue }) =>
          getValue<boolean>() ? (
            <Chip size="small" label="Pieces" sx={{ bgcolor: "rgba(232,163,61,0.22)", color: brand.charcoal }} />
          ) : (
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              —
            </Typography>
          ),
      },
      {
        accessorKey: "productCount",
        header: "Products",
        meta: { align: "right" },
        cell: ({ getValue }) => <Typography sx={{ fontVariantNumeric: "tabular-nums" }}>{getValue<number>()}</Typography>,
      },
      {
        accessorKey: "isActive",
        header: "Status",
        cell: ({ getValue }) =>
          getValue<boolean>() ? (
            <Chip size="small" label="Active" color="success" variant="outlined" />
          ) : (
            <Chip size="small" label="Inactive" variant="outlined" />
          ),
      },
      {
        id: "sort",
        header: "Order",
        meta: { align: "center", width: 120 },
        cell: ({ row }) => (
          <Box sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
            <IconButton
              size="small"
              aria-label={`Move ${row.original.name} up`}
              disabled={busy || row.index === 0}
              onClick={() => move(row.index, -1)}
            >
              <ArrowUp size={16} />
            </IconButton>
            <IconButton
              size="small"
              aria-label={`Move ${row.original.name} down`}
              disabled={busy || row.index === rows.length - 1}
              onClick={() => move(row.index, 1)}
            >
              <ArrowDown size={16} />
            </IconButton>
          </Box>
        ),
      },
      {
        id: "actions",
        header: "Actions",
        meta: { align: "right", width: 150 },
        cell: ({ row }) => {
          const c = row.original;
          return (
            <Box sx={{ display: "inline-flex", gap: 0.5 }}>
              <Tooltip title="Edit">
                <span>
                  <IconButton size="small" aria-label={`Edit ${c.name}`} onClick={() => openDialog(c)} disabled={busy}>
                    <Pencil size={16} />
                  </IconButton>
                </span>
              </Tooltip>
              <Tooltip title={c.isActive ? "Deactivate" : "Activate"}>
                <span>
                  <IconButton
                    size="small"
                    aria-label={`${c.isActive ? "Deactivate" : "Activate"} ${c.name}`}
                    disabled={busy}
                    onClick={() =>
                      run(
                        () => toggleCategoryAction({ id: c.id, active: !c.isActive }),
                        c.isActive ? `${c.name} deactivated` : `${c.name} activated`,
                      )
                    }
                  >
                    {c.isActive ? <EyeOff size={16} /> : <Eye size={16} />}
                  </IconButton>
                </span>
              </Tooltip>
              <Tooltip title="Delete">
                <span>
                  <IconButton
                    size="small"
                    aria-label={`Delete ${c.name}`}
                    disabled={busy}
                    onClick={() => setToDelete(c)}
                    sx={{ color: "error.main" }}
                  >
                    <Trash2 size={16} />
                  </IconButton>
                </span>
              </Tooltip>
            </Box>
          );
        },
      },
    ];
  }, [rows, busy]);

  return (
    <Box sx={{ maxWidth: 1080 }}>
      <PageHeader
        overline="Catalog"
        title="Categories"
        description="Group your menu for the POS. Categories that count pieces feed the pieces sold figures in the reports."
        actions={
          rows.length ? (
            <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => openDialog(null)}>
              Add category
            </Button>
          ) : null
        }
      />

      <DataTable
        ariaLabel="Categories"
        columns={columns}
        data={rows}
        getRowId={(r) => String(r.id)}
        rowSx={(r) => (r.isActive ? undefined : { "& td": { color: "text.secondary" }, "& img": { opacity: 0.5 } })}
        emptyState={<EmptyState onAdd={() => openDialog(null)} />}
      />

      {dialog.open ? (
        <CategoryDialog
          key={dialog.key}
          open
          editing={dialog.editing}
          nextSortOrder={nextSortOrder}
          onClose={() => setDialog((d) => ({ ...d, open: false }))}
          onSaved={(row, created) => {
            setDialog((d) => ({ ...d, open: false }));
            setToast({ severity: "success", message: created ? `${row.name} added` : `${row.name} saved` });
          }}
        />
      ) : null}

      <ConfirmDialog
        open={toDelete !== null}
        title="Delete category?"
        tone="danger"
        confirmLabel="Delete"
        loading={busy}
        message={
          toDelete && toDelete.productCount > 0
            ? `${toDelete.name} still has ${toDelete.productCount} product${toDelete.productCount === 1 ? "" : "s"}. Move or delete its products first.`
            : `${toDelete?.name ?? "This category"} will be removed from the menu. Past orders are not affected.`
        }
        onClose={() => setToDelete(null)}
        onConfirm={() => {
          const c = toDelete;
          if (!c) return;
          run(() => deleteCategoryAction({ id: c.id }), `${c.name} deleted`, () => setToDelete(null));
        }}
      />

      <Snackbar
        open={toast !== null}
        autoHideDuration={4000}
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
