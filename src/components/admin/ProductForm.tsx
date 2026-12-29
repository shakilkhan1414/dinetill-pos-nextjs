"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Decimal from "decimal.js";
import { Controller, useFieldArray, useForm, useWatch, type Control, type FieldPath } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import FormControlLabel from "@mui/material/FormControlLabel";
import IconButton from "@mui/material/IconButton";
import MenuItem from "@mui/material/MenuItem";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import Checkbox from "@mui/material/Checkbox";
import MuiLink from "@mui/material/Link";
import ImageField, { EMPTY_IMAGE, type ImageValue } from "@/components/admin/ImageField";
import PageHeader from "@/components/admin/PageHeader";
import { formatBDT } from "@/lib/money";
import type { ProductDetail } from "@/server/catalog/products";
import { productInput, type ProductData, type ProductInput } from "@/server/catalog/schemas";
import { createProductAction, updateProductAction } from "@/app/(admin)/admin/products/actions";
import { ui } from "@/theme/tokens";
import PageSkeleton from "@/components/admin/PageSkeleton";
import Panel from "@/components/ui/Panel";
import { useToast } from "@/components/ui/Toast";
import { callAction } from "@/lib/call-action";
import { isRenderedProductField } from "./product-field-paths";

export type AddonGroupOption = { id: number; name: string; isActive: boolean; options: string[] };
export type CategoryOption = { id: number; name: string; countsPieces: boolean; isActive: boolean };

type FormIn = ProductInput;
type Variant = FormIn["variants"][number];

const LIST_PATH = "/admin/products";
const QUICK = [5, 8, 10] as const;
const MONEY_RE = /^\d{1,10}(\.\d{1,2})?$/;

const blankVariant = (sortOrder: number, name = "", pieces = 0): Variant => ({
  name,
  piecesPerUnit: pieces,
  price: "",
  costPrice: "0",
  sku: "",
  isActive: true,
  sortOrder,
});

function defaults(product: ProductDetail | null, categories: CategoryOption[]): FormIn {
  if (product) {
    return {
      categoryId: product.categoryId,
      name: product.name,
      description: product.description ?? "",
      countsPieces: product.countsPieces,
      isPopular: product.isPopular,
      isFeatured: product.isFeatured,
      isAvailable: product.isAvailable,
      prepNote: product.prepNote ?? "",
      sortOrder: product.sortOrder,
      modifierGroupIds: product.modifierGroupIds,
      variants: product.variants.map((v) => ({ ...v, sku: v.sku ?? "" })),
    };
  }
  const first = categories.find((c) => c.isActive) ?? categories[0];
  return {
    categoryId: first?.id ?? 0,
    name: "",
    description: "",
    countsPieces: first?.countsPieces ?? false,
    isPopular: false,
    isFeatured: false,
    isAvailable: true,
    prepNote: "",
    sortOrder: 0,
    modifierGroupIds: [],
    variants: first?.countsPieces ? QUICK.map((n, i) => blankVariant(i, `${n} pcs`, n)) : [blankVariant(0)],
  };
}

/** Live price − cost hint; only rendered for users with reports.financial. */
function MarginHint({ control, index }: { control: Control<FormIn, unknown, ProductData>; index: number }) {
  const [price, cost] = useWatch({ control, name: [`variants.${index}.price`, `variants.${index}.costPrice`] });
  const p = String(price ?? "").trim();
  const c = String(cost ?? "").trim();
  if (!MONEY_RE.test(p) || !MONEY_RE.test(c) || new Decimal(p).lte(0)) {
    return (
      <Typography variant="caption" sx={{ color: "text.secondary" }}>
        Margin —
      </Typography>
    );
  }
  const margin = new Decimal(p).minus(c);
  const pct = margin.div(p).times(100).toDecimalPlaces(1, Decimal.ROUND_HALF_UP);
  return (
    <Typography variant="caption" sx={{ color: margin.isNegative() ? "error.main" : ui.good, fontWeight: 700 }}>
      Margin {formatBDT(margin)} ({pct.toFixed(1)}%)
    </Typography>
  );
}

export function ProductFormSkeleton() {
  return <PageSkeleton label="product" rows={2} rowHeight={300} />;
}

export default function ProductForm({
  product,
  categories,
  groups,
  canSeeMargin,
}: {
  product: ProductDetail | null;
  categories: CategoryOption[];
  groups: AddonGroupOption[];
  canSeeMargin: boolean;
}) {
  const router = useRouter();
  const editing = product !== null;
  const [busy, startTransition] = useTransition();
  const [image, setImage] = useState<ImageValue>(EMPTY_IMAGE);
  const [imageError, setImageError] = useState<string>();
  const toast = useToast();
  const [formError, setFormError] = useState<string>();

  const {
    register,
    control,
    handleSubmit,
    setError,
    setValue,
    formState: { errors },
  } = useForm<FormIn, unknown, ProductData>({
    resolver: zodResolver(productInput),
    defaultValues: defaults(product, categories),
  });
  const { fields, append, remove, move } = useFieldArray({ control, name: "variants", keyName: "key" });
  const variantNames = useWatch({ control, name: "variants" }).map((v) => (v.name ?? "").trim().toLowerCase());

  const submit = handleSubmit((data) => {
    setFormError(undefined);
    setImageError(undefined);
    const payload = { ...data, image: undefined, variants: data.variants.map((v, i) => ({ ...v, sortOrder: i })) };
    const fd = new FormData();
    if (product) fd.set("id", String(product.id));
    fd.set("data", JSON.stringify(payload));
    if (image.file) fd.set("image", image.file);
    else if (image.remove) fd.set("removeImage", "true");

    startTransition(async () => {
      const result = await callAction(() => (product ? updateProductAction(fd) : createProductAction(fd)));
      if (result.ok) {
        toast({ severity: "success", message: `${result.data.name} ${editing ? "saved" : "added"}` });
        router.push(LIST_PATH);
        return;
      }
      const fe = result.fieldErrors ?? {};
      let mapped = false;
      for (const [key, message] of Object.entries(fe)) {
        if (key === "image") {
          setImageError(message);
          mapped = true;
        } else if (isRenderedProductField(key)) {
          setError(key as FieldPath<FormIn>, { message });
          mapped = true;
        }
      }
      if (!mapped) setFormError(result.error);
    });
  });

  const nextSort = () => fields.length;
  const variantsError = errors.variants?.root?.message ?? errors.variants?.message;
  const errorFor = (i: number, f: keyof Variant) => errors.variants?.[i]?.[f]?.message as string | undefined;

  return (
    <>
      <PageHeader
        title={editing ? product.name : "New product"}
        back={{ href: LIST_PATH, label: "Products" }}
        description={editing ? "Past orders keep the prices they were sold at." : "Something the till sells, in one or more sizes."}
      />

      <Box component="form" noValidate onSubmit={submit} sx={{ display: "grid", gap: 2 }}>
        {formError ? <Alert severity="error">{formError}</Alert> : null}

        <Panel title="Details">
          <Box sx={{ display: "grid", gap: 2.5, gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" } }}>
            <Controller
              control={control}
              name="categoryId"
              render={({ field }) => (
                <TextField
                  select
                  label="Category"
                  value={categories.some((c) => c.id === field.value) ? field.value : ""}
                  onChange={(e) => {
                    const id = Number(e.target.value);
                    field.onChange(id);
                    const cat = categories.find((c) => c.id === id);
                    if (cat) setValue("countsPieces", cat.countsPieces);
                  }}
                  disabled={busy}
                  error={!!errors.categoryId}
                  helperText={errors.categoryId?.message ?? "The pieces setting follows the category; you can override it below"}
                >
                  {categories.map((c) => (
                    <MenuItem key={c.id} value={c.id}>
                      {c.name}
                      {c.isActive ? "" : " (inactive)"}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            />
            <TextField
              label="Name"
              disabled={busy}
              error={!!errors.name}
              helperText={errors.name?.message ?? "2–80 characters, e.g. Crispy Chicken Wings"}
              slotProps={{ htmlInput: { maxLength: 80 } }}
              {...register("name")}
            />
            <TextField
              label="Description"
              multiline
              minRows={2}
              disabled={busy}
              error={!!errors.description}
              helperText={errors.description?.message ?? "Optional, up to 1000 characters"}
              slotProps={{ htmlInput: { maxLength: 1000 } }}
              sx={{ gridColumn: { md: "1 / -1" } }}
              {...register("description")}
            />
            <TextField
              label="Prep note (kitchen)"
              disabled={busy}
              error={!!errors.prepNote}
              helperText={errors.prepNote?.message ?? "Optional, e.g. Serve with tomato achar"}
              slotProps={{ htmlInput: { maxLength: 500 } }}
              {...register("prepNote")}
            />
            <TextField
              label="Sort order"
              type="number"
              disabled={busy}
              error={!!errors.sortOrder}
              helperText={errors.sortOrder?.message ?? "Lower numbers come first within the category"}
              slotProps={{ htmlInput: { min: 0, max: 9999, step: 1 } }}
              {...register("sortOrder", { valueAsNumber: true })}
            />
            <ImageField
              currentUrl={product?.image ?? null}
              value={image}
              onChange={(v) => {
                setImageError(undefined);
                setImage(v);
              }}
              error={imageError}
              disabled={busy}
            />
            <Box sx={{ display: "grid", alignContent: "start", gap: 0.5 }}>
              {(
                [
                  ["isAvailable", "On sale at the till"],
                  ["countsPieces", "Count pieces sold"],
                  ["isPopular", "Popular"],
                  ["isFeatured", "Featured"],
                ] as const
              ).map(([name, label]) => (
                <Controller
                  key={name}
                  control={control}
                  name={name}
                  render={({ field }) => (
                    <FormControlLabel control={<Switch checked={!!field.value} onChange={(_, v) => field.onChange(v)} disabled={busy} />} label={label} />
                  )}
                />
              ))}
            </Box>
          </Box>
        </Panel>

        <Panel
          title="Sizes and prices"
          subtitle={`Each size has its own price${canSeeMargin ? ", cost and margin" : " and cost"}.`}
          action={
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
              {QUICK.map((n) => (
                <Button
                  key={n}
                  size="small"
                  variant="outlined"
                  disabled={busy || variantNames.includes(`${n} pcs`)}
                  onClick={() => append(blankVariant(nextSort(), `${n} pcs`, n))}
                >
                  Add {n} pcs
                </Button>
              ))}
              <Button size="small" variant="contained" startIcon={<Plus size={16} />} disabled={busy} onClick={() => append(blankVariant(nextSort()))}>
                Add size
              </Button>
            </Box>
          }
        >
          {variantsError ? (
            <Alert severity="error" sx={{ mb: 2 }}>
              {variantsError}
            </Alert>
          ) : null}

          <Box sx={{ display: "grid", gap: 1.5 }}>
            {fields.map((f, i) => (
              <Box
                key={f.key}
                role="group"
                aria-label={`Size ${i + 1}`}
                sx={{
                  display: "grid",
                  gap: 1.5,
                  alignItems: "start",
                  gridTemplateColumns: { xs: "1fr 1fr", md: "1.4fr 0.7fr 1fr 1fr 1.1fr auto auto" },
                  p: 1.5,
                  borderRadius: "12px",
                  border: `1px solid ${ui.line}`,
                }}
              >
                <TextField
                  size="small"
                  label="Name"
                  disabled={busy}
                  error={!!errorFor(i, "name")}
                  helperText={errorFor(i, "name")}
                  slotProps={{ htmlInput: { maxLength: 40 } }}
                  {...register(`variants.${i}.name`)}
                />
                <TextField
                  size="small"
                  label="Pieces"
                  type="number"
                  disabled={busy}
                  error={!!errorFor(i, "piecesPerUnit")}
                  helperText={errorFor(i, "piecesPerUnit")}
                  slotProps={{ htmlInput: { min: 0, max: 100, step: 1 } }}
                  {...register(`variants.${i}.piecesPerUnit`, { valueAsNumber: true })}
                />
                <TextField
                  size="small"
                  label="Price (৳)"
                  disabled={busy}
                  error={!!errorFor(i, "price")}
                  helperText={errorFor(i, "price")}
                  slotProps={{ htmlInput: { inputMode: "decimal" } }}
                  {...register(`variants.${i}.price`)}
                />
                <Box sx={{ display: "grid", gap: 0.25 }}>
                  <TextField
                    size="small"
                    label="Cost (৳)"
                    disabled={busy}
                    error={!!errorFor(i, "costPrice")}
                    helperText={errorFor(i, "costPrice")}
                    slotProps={{ htmlInput: { inputMode: "decimal" } }}
                    {...register(`variants.${i}.costPrice`)}
                  />
                  {canSeeMargin ? <MarginHint control={control} index={i} /> : null}
                </Box>
                <TextField
                  size="small"
                  label="SKU"
                  disabled={busy}
                  error={!!errorFor(i, "sku")}
                  helperText={errorFor(i, "sku")}
                  slotProps={{ htmlInput: { maxLength: 64 } }}
                  {...register(`variants.${i}.sku`)}
                />
                <Controller
                  control={control}
                  name={`variants.${i}.isActive`}
                  render={({ field }) => (
                    <FormControlLabel
                      sx={{ m: 0 }}
                      control={<Switch size="small" checked={!!field.value} onChange={(_, v) => field.onChange(v)} disabled={busy} />}
                      label="Active"
                    />
                  )}
                />
                <Box sx={{ display: "inline-flex", gap: 0.25, justifySelf: "end" }}>
                  <IconButton size="small" aria-label={`Move size ${i + 1} up`} disabled={busy || i === 0} onClick={() => move(i, i - 1)}>
                    <ArrowUp size={16} />
                  </IconButton>
                  <IconButton size="small" aria-label={`Move size ${i + 1} down`} disabled={busy || i === fields.length - 1} onClick={() => move(i, i + 1)}>
                    <ArrowDown size={16} />
                  </IconButton>
                  <Tooltip title={fields.length === 1 ? "A product needs at least one size" : "Remove"}>
                    <span>
                      <IconButton
                        size="small"
                        aria-label={`Remove size ${i + 1}`}
                        disabled={busy || fields.length === 1}
                        onClick={() => remove(i)}
                        sx={{ color: "error.main" }}
                      >
                        <Trash2 size={16} />
                      </IconButton>
                    </span>
                  </Tooltip>
                </Box>
              </Box>
            ))}
          </Box>
          {editing ? (
            <Typography variant="caption" sx={{ display: "block", mt: 1.5, color: "text.secondary" }}>
              Removing a size takes it off the menu; past orders keep it.
            </Typography>
          ) : null}
        </Panel>

        <Panel title="Add-ons" subtitle="What the till asks when this product is picked.">
          {groups.length === 0 ? (
            <Typography sx={{ color: ui.muted }}>
              No add-on groups yet.{" "}
              <MuiLink component={Link} href="/admin/addons">
                Create one
              </MuiLink>{" "}
              for extras, dips or spice level.
            </Typography>
          ) : (
            <Controller
              control={control}
              name="modifierGroupIds"
              render={({ field }) => {
                const picked = field.value ?? [];
                return (
                  <Box
                    role="group"
                    aria-label="Add-on groups"
                    sx={{ display: "grid", gap: 1, gridTemplateColumns: "repeat(auto-fill, minmax(min(230px, 100%), 1fr))" }}
                  >
                    {groups.map((g) => {
                      const on = picked.includes(g.id);
                      return (
                        <FormControlLabel
                          key={g.id}
                          disabled={busy}
                          control={<Checkbox checked={on} onChange={(_, v) => field.onChange(v ? [...picked, g.id] : picked.filter((id) => id !== g.id))} />}
                          label={
                            <Box>
                              <Box sx={{ fontWeight: 600 }}>
                                {g.name}
                                {g.isActive ? "" : " (off)"}
                              </Box>
                              <Box sx={{ fontSize: 13, color: ui.muted }}>{g.options.join(", ")}</Box>
                            </Box>
                          }
                          sx={{
                            m: 0,
                            p: 1,
                            pr: 1.5,
                            alignItems: "flex-start",
                            borderRadius: "12px",
                            border: `1px solid ${on ? ui.primary : ui.line}`,
                            bgcolor: on ? ui.primarySoft : "transparent",
                          }}
                        />
                      );
                    })}
                  </Box>
                );
              }}
            />
          )}
          {errors.modifierGroupIds?.message ? (
            <Alert severity="error" sx={{ mt: 1.5 }}>
              {errors.modifierGroupIds.message}
            </Alert>
          ) : null}
        </Panel>

        <Box sx={{ display: "flex", justifyContent: "flex-end", gap: 1.5 }}>
          <Button component={Link} href={LIST_PATH} color="inherit" disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={busy} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}>
            {editing ? "Save changes" : "Add product"}
          </Button>
        </Box>
      </Box>
    </>
  );
}
