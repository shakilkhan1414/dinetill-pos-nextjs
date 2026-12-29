"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Decimal from "decimal.js";
import { isRenderedProductField } from "./product-field-paths";
import { Controller, useFieldArray, useForm, useWatch, type Control, type FieldPath } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import FormControlLabel from "@mui/material/FormControlLabel";
import IconButton from "@mui/material/IconButton";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import Skeleton from "@mui/material/Skeleton";
import Snackbar from "@mui/material/Snackbar";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { ArrowDown, ArrowLeft, ArrowUp, Plus, Trash2 } from "lucide-react";
import ImageField, { EMPTY_IMAGE, type ImageValue } from "@/components/admin/ImageField";
import PageHeader from "@/components/admin/PageHeader";
import { formatBDT } from "@/lib/money";
import type { ActionResult } from "@/server/action";
import type { ProductDetail, ProductListRow } from "@/server/catalog/products";
import { productInput, type ProductData, type ProductInput } from "@/server/catalog/schemas";
import { createProductAction, updateProductAction } from "@/app/(admin)/admin/products/actions";
import { brand } from "@/theme/theme";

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
    <Typography variant="caption" sx={{ color: margin.isNegative() ? "error.main" : "success.dark", fontWeight: 700 }}>
      Margin {formatBDT(margin)} ({pct.toFixed(1)}%)
    </Typography>
  );
}


const SECTION_SX = { p: { xs: 2, md: 3 }, borderRadius: "14px" } as const;

export function ProductFormSkeleton() {
  return (
    <Box sx={{ maxWidth: 1080 }} aria-busy="true" aria-label="Loading product">
      <Skeleton variant="rounded" width={120} height={16} sx={{ mb: 1 }} />
      <Skeleton variant="rounded" width={300} height={40} sx={{ mb: 4 }} />
      <Skeleton variant="rounded" height={380} sx={{ mb: 3, borderRadius: "14px" }} />
      <Skeleton variant="rounded" height={260} sx={{ borderRadius: "14px" }} />
    </Box>
  );
}

export default function ProductForm({
  product,
  categories,
  canSeeMargin,
}: {
  product: ProductDetail | null;
  categories: CategoryOption[];
  canSeeMargin: boolean;
}) {
  const router = useRouter();
  const editing = product !== null;
  const [busy, startTransition] = useTransition();
  const [image, setImage] = useState<ImageValue>(EMPTY_IMAGE);
  const [imageError, setImageError] = useState<string>();
  const [toast, setToast] = useState<string | null>(null);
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
      let result: ActionResult<ProductListRow>;
      try {
        result = product ? await updateProductAction(fd) : await createProductAction(fd);
      } catch {
        result = { ok: false, error: "Could not reach the server. Please try again." };
      }
      if (result.ok) {
        setToast(`${result.data.name} ${editing ? "saved" : "added"}`);
        router.push(`${LIST_PATH}?saved=${encodeURIComponent(`${result.data.name} ${editing ? "saved" : "added"}`)}`);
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
    <Box sx={{ maxWidth: 1080 }}>
      <Button component={Link} href={LIST_PATH} startIcon={<ArrowLeft size={16} />} color="inherit" sx={{ mb: 1, ml: -1 }}>
        Products
      </Button>
      <PageHeader
        overline="Catalog"
        title={editing ? product.name : "New product"}
        description={editing ? "Edit details and portion variants. Past orders keep the prices they were sold at." : "Add a menu item with its portion variants, e.g. 5 / 8 / 10 pcs."}
      />

      <Box component="form" noValidate onSubmit={submit} sx={{ display: "grid", gap: 3 }}>
        {formError ? <Alert severity="error">{formError}</Alert> : null}

        <Paper variant="outlined" sx={SECTION_SX}>
          <Typography variant="h6" component="h2" sx={{ fontWeight: 700, mb: 2 }}>
            Details
          </Typography>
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
                  ["isAvailable", "Available (sellable in POS)"],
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
                    <FormControlLabel
                      control={<Switch checked={!!field.value} onChange={(_, v) => field.onChange(v)} disabled={busy} />}
                      label={label}
                    />
                  )}
                />
              ))}
            </Box>
          </Box>
        </Paper>

        <Paper variant="outlined" sx={SECTION_SX}>
          <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 1.5, mb: 2 }}>
            <Box>
              <Typography variant="h6" component="h2" sx={{ fontWeight: 700 }}>
                Variants
              </Typography>
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                Each portion has its own price{canSeeMargin ? ", cost and margin" : " and cost"}. Pieces feed the pieces sold figures in the reports.
              </Typography>
            </Box>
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
                Add variant
              </Button>
            </Box>
          </Box>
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
                aria-label={`Variant ${i + 1}`}
                sx={{
                  display: "grid",
                  gap: 1.5,
                  alignItems: "start",
                  gridTemplateColumns: { xs: "1fr 1fr", md: "1.4fr 0.7fr 1fr 1fr 1.1fr auto auto" },
                  p: 1.5,
                  borderRadius: "12px",
                  border: `1px solid ${brand.line}`,
                  bgcolor: i % 2 ? "transparent" : brand.cream,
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
                  <IconButton size="small" aria-label={`Move variant ${i + 1} up`} disabled={busy || i === 0} onClick={() => move(i, i - 1)}>
                    <ArrowUp size={16} />
                  </IconButton>
                  <IconButton
                    size="small"
                    aria-label={`Move variant ${i + 1} down`}
                    disabled={busy || i === fields.length - 1}
                    onClick={() => move(i, i + 1)}
                  >
                    <ArrowDown size={16} />
                  </IconButton>
                  <Tooltip title={fields.length === 1 ? "A product needs at least one variant" : "Remove"}>
                    <span>
                      <IconButton
                        size="small"
                        aria-label={`Remove variant ${i + 1}`}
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
              Removing a variant hides it from the menu; past orders keep their snapshot.
            </Typography>
          ) : null}
        </Paper>

        <Box sx={{ display: "flex", justifyContent: "flex-end", gap: 1.5 }}>
          <Button component={Link} href={LIST_PATH} color="inherit" disabled={busy}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={busy}
            startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}
          >
            {editing ? "Save changes" : "Add product"}
          </Button>
        </Box>
      </Box>


      <Snackbar open={toast !== null} autoHideDuration={4000} onClose={() => setToast(null)} anchorOrigin={{ vertical: "bottom", horizontal: "center" }}>
        {toast ? (
          <Alert severity="success" variant="filled" onClose={() => setToast(null)} sx={{ width: "100%" }}>
            {toast}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Box>
  );
}
