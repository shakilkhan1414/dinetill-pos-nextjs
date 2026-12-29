"use client";

import { useCallback, useMemo, useState, useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { ColumnDef } from "@tanstack/react-table";
import type { z } from "zod";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import FormControlLabel from "@mui/material/FormControlLabel";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { ArrowDown, ArrowUp, Eye, EyeOff, Pencil, Plus, Tags, Trash2 } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import DataTable from "@/components/admin/DataTable";
import ImageField, { EMPTY_IMAGE, type ImageValue } from "@/components/admin/ImageField";
import PageHeader from "@/components/admin/PageHeader";
import type { ActionResult } from "@/server/action";
import type { CategoryRow } from "@/server/catalog/categories";
import { categoryInput } from "@/server/catalog/schemas";
import IconAction from "@/components/admin/IconAction";
import Thumb from "@/components/admin/Thumb";
import Badge from "@/components/ui/Badge";
import EmptyState from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { callAction } from "@/lib/call-action";
import { createCategoryAction, deleteCategoryAction, reorderCategoriesAction, toggleCategoryAction, updateCategoryAction } from "./actions";

const formSchema = categoryInput.omit({ image: true });
type FormIn = z.input<typeof formSchema>;
type FormOut = z.output<typeof formSchema>;
const FORM_FIELDS = ["name", "countsPieces", "isActive", "sortOrder"] as const;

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
      const result = await callAction(() => (editing ? updateCategoryAction(fd) : createCategoryAction(fd)));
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
        <DialogTitle id="category-dialog-title">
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
                  label="Show on the till"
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
        <DialogActions>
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

export default function CategoriesClient({ rows }: { rows: CategoryRow[] }) {
  const [dialog, setDialog] = useState<{ open: boolean; editing: CategoryRow | null; key: number }>({
    open: false,
    editing: null,
    key: 0,
  });
  const [toDelete, setToDelete] = useState<CategoryRow | null>(null);
  const toast = useToast();
  const [busy, startBusy] = useTransition();

  const nextSortOrder = rows.length ? Math.min(9999, Math.max(...rows.map((r) => r.sortOrder)) + 10) : 0;
  const openDialog = (editing: CategoryRow | null) => setDialog((d) => ({ open: true, editing, key: d.key + 1 }));

  const run = useCallback(
    <T,>(action: () => Promise<ActionResult<T>>, success: string, after?: () => void) =>
      startBusy(async () => {
        const result = await callAction(action);
        toast(result.ok ? { severity: "success", message: success } : { severity: "error", message: result.error });
        after?.();
      }),
    [toast],
  );

  const columns = useMemo<ColumnDef<CategoryRow>[]>(() => {
    const move = (index: number, delta: -1 | 1) => {
      const ids = rows.map((r) => r.id);
      const [moved] = ids.splice(index, 1);
      ids.splice(index + delta, 0, moved);
      run(() => reorderCategoriesAction({ ids }), "Order updated");
    };
    return [
      {
        accessorKey: "name",
        header: "Name",
        cell: ({ row }) => (
          <Thumb src={row.original.image} name={row.original.name}>
            <Box sx={{ fontWeight: 650 }}>{row.original.name}</Box>
          </Thumb>
        ),
      },
      {
        accessorKey: "countsPieces",
        header: "Counted in",
        meta: { hideOnMobile: true },
        cell: ({ getValue }) =>
          (getValue<boolean>() ? <Badge tone="accent">Pieces</Badge> : null),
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
          (getValue<boolean>() ? <Badge tone="good">On the menu</Badge> : <Badge>Hidden</Badge>),
      },
      {
        id: "sort",
        header: "Order",
        meta: { align: "center", width: 120 },
        cell: ({ row }) => (
          <Box sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
            <IconAction title="Move up" label={`Move ${row.original.name} up`} disabled={busy || row.index === 0} onClick={() => move(row.index, -1)} icon={<ArrowUp size={17} />} />
            <IconAction title="Move down" label={`Move ${row.original.name} down`} disabled={busy || row.index === rows.length - 1} onClick={() => move(row.index, 1)} icon={<ArrowDown size={17} />} />
          </Box>
        ),
      },
      {
        id: "actions",
        header: "",
        meta: { align: "right", width: 150 },
        cell: ({ row }) => {
          const c = row.original;
          return (
            <Box sx={{ display: "inline-flex", gap: 0.5 }}>
              <IconAction title="Edit" label={`Edit ${c.name}`} disabled={busy} onClick={() => openDialog(c)} icon={<Pencil size={17} />} />
              <IconAction
                title={c.isActive ? "Hide from the menu" : "Show on the menu"}
                label={`${c.isActive ? "Hide" : "Show"} ${c.name}`}
                disabled={busy}
                onClick={() => run(() => toggleCategoryAction({ id: c.id, active: !c.isActive }), c.isActive ? `${c.name} is hidden` : `${c.name} is back on the menu`)}
                icon={c.isActive ? <EyeOff size={17} /> : <Eye size={17} />}
              />
              <IconAction title="Delete" label={`Delete ${c.name}`} danger disabled={busy} onClick={() => setToDelete(c)} icon={<Trash2 size={17} />} />
            </Box>
          );
        },
      },
    ];
  }, [rows, busy, run]);

  return (
    <>
      <PageHeader
        title="Categories"
        description="The groups on the till, in the order they appear there."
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
        emptyState={
          <EmptyState
            icon={<Tags size={24} />}
            title="No categories yet"
            hint="Categories group the menu on the till, for example Burgers, Fried Chicken and Drinks."
            action={
              <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => openDialog(null)}>
                Add category
              </Button>
            }
          />
        }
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
            toast({ severity: "success", message: created ? `${row.name} added` : `${row.name} saved` });
          }}
        />
      ) : null}

      <ConfirmDialog
        open={toDelete !== null}
        title={`Delete ${toDelete?.name ?? "category"}?`}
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
    </>
  );
}
