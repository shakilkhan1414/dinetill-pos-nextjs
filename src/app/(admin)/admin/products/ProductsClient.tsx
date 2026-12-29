"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { motion, useReducedMotion } from "framer-motion";
import type { ColumnDef } from "@tanstack/react-table";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import LinearProgress from "@mui/material/LinearProgress";
import MenuItem from "@mui/material/MenuItem";
import Snackbar from "@mui/material/Snackbar";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { Pencil, Plus, Search, Sparkles, Star, Trash2, UtensilsCrossed } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import DataTable from "@/components/admin/DataTable";
import PageHeader from "@/components/admin/PageHeader";
import { AppMark } from "@/components/brand/Logo";
import { formatBDT } from "@/lib/money";
import type { ActionResult } from "@/server/action";
import type { ProductListRow } from "@/server/catalog/products";
import { brand } from "@/theme/theme";
import { deleteProductAction, setProductAvailabilityAction, setProductFlagsAction } from "./actions";

type Status = "all" | "available" | "unavailable";
type Filter = { search: string; categoryId: number | null; status: Status };
type Toast = { severity: "success" | "error"; message: string };

/** "৳100" for whole taka, "৳99.50" otherwise. */
const taka = (v: string) => formatBDT(v).replace(/\.00$/, "");
const priceRange = (r: ProductListRow) => (r.priceFrom === r.priceTo ? taka(r.priceFrom) : `${taka(r.priceFrom)} – ${taka(r.priceTo)}`);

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
        <UtensilsCrossed size={18} color={brand.muted} aria-hidden />
      )}
    </Box>
  );
}

function EmptyState({ filtered, onClear }: { filtered: boolean; onClear: () => void }) {
  const reduce = useReducedMotion();
  return (
    <motion.div initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
      <Box sx={{ display: "grid", justifyItems: "center", gap: 1.5 }}>
        <AppMark size={64} />
        {filtered ? (
          <>
            <Typography sx={{ fontWeight: 700 }}>No products match these filters</Typography>
            <Button variant="outlined" onClick={onClear}>
              Clear filters
            </Button>
          </>
        ) : (
          <>
            <Typography sx={{ fontWeight: 700 }}>No products yet — add your first one</Typography>
            <Typography sx={{ color: "text.secondary", maxWidth: 400 }}>
              Products are what the cashier sells, e.g. Crispy Chicken Wings with 5 / 8 / 10 pcs portions.
            </Typography>
            <Button component={Link} href="/admin/products/new" variant="contained" startIcon={<Plus size={18} />} sx={{ mt: 1 }}>
              Add product
            </Button>
          </>
        )}
      </Box>
    </motion.div>
  );
}

export default function ProductsClient({
  rows,
  categories,
  filter,
  total,
  saved,
}: {
  rows: ProductListRow[];
  categories: { id: number; name: string }[];
  filter: Filter;
  total: number;
  saved: string | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [navigating, startNav] = useTransition();
  const [busy, startBusy] = useTransition();
  const [search, setSearch] = useState(filter.search);
  const [toDelete, setToDelete] = useState<ProductListRow | null>(null);
  const [toast, setToast] = useState<Toast | null>(saved ? { severity: "success", message: saved } : null);

  const go = (next: Partial<Filter>) => {
    const f = { ...filter, search, ...next };
    const params = new URLSearchParams();
    if (f.search.trim()) params.set("q", f.search.trim());
    if (f.categoryId) params.set("category", String(f.categoryId));
    if (f.status !== "all") params.set("status", f.status);
    const qs = params.toString();
    startNav(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };

  // Drop the one-shot `saved` flash from the URL; debounce search into the URL.
  useEffect(() => {
    if (saved) go({});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on arrival
  }, []);
  useEffect(() => {
    if (search === filter.search) return;
    const t = setTimeout(() => go({ search }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `go` closes over the latest filter
  }, [search]);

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

  const columns = useMemo<ColumnDef<ProductListRow>[]>(
    () => [
      {
        id: "image",
        header: "",
        meta: { width: 64 },
        cell: ({ row }) => <Thumb src={row.original.image} name={row.original.name} />,
      },
      {
        accessorKey: "name",
        header: "Name",
        cell: ({ row }) => {
          const p = row.original;
          return (
            <Box sx={{ minWidth: 0 }}>
              <Typography
                component={Link}
                href={`/admin/products/${p.id}`}
                sx={{ fontWeight: 700, color: "inherit", textDecoration: "none", "&:hover": { textDecoration: "underline" } }}
              >
                {p.name}
              </Typography>
              <Box sx={{ display: "flex", gap: 0.75, mt: 0.5, flexWrap: "wrap" }}>
                {p.countsPieces ? <Chip size="small" label="Pieces" sx={{ bgcolor: "rgba(232,163,61,0.22)", color: brand.charcoal, height: 20 }} /> : null}
                {p.isAvailable ? null : <Chip size="small" label="Unavailable" variant="outlined" sx={{ height: 20 }} />}
              </Box>
            </Box>
          );
        },
      },
      {
        accessorKey: "categoryName",
        header: "Category",
        meta: { hideOnMobile: true },
        cell: ({ getValue }) => <Typography variant="body2">{getValue<string>()}</Typography>,
      },
      {
        id: "flags",
        header: "Flags",
        meta: { align: "center", width: 104 },
        cell: ({ row }) => {
          const p = row.original;
          return (
            <Box sx={{ display: "inline-flex", gap: 0.25 }}>
              <Tooltip title={p.isPopular ? "Popular — click to unmark" : "Mark as popular"}>
                <span>
                  <IconButton
                    size="small"
                    aria-label={`${p.isPopular ? "Unmark" : "Mark"} ${p.name} as popular`}
                    aria-pressed={p.isPopular}
                    disabled={busy}
                    onClick={() =>
                      run(
                        () => setProductFlagsAction({ id: p.id, isPopular: !p.isPopular }),
                        p.isPopular ? `${p.name} unmarked as popular` : `${p.name} marked popular`,
                      )
                    }
                  >
                    <Star size={18} color={p.isPopular ? brand.saffron : brand.muted} fill={p.isPopular ? brand.saffron : "none"} />
                  </IconButton>
                </span>
              </Tooltip>
              <Tooltip title={p.isFeatured ? "Featured — click to unmark" : "Mark as featured"}>
                <span>
                  <IconButton
                    size="small"
                    aria-label={`${p.isFeatured ? "Unmark" : "Mark"} ${p.name} as featured`}
                    aria-pressed={p.isFeatured}
                    disabled={busy}
                    onClick={() =>
                      run(
                        () => setProductFlagsAction({ id: p.id, isFeatured: !p.isFeatured }),
                        p.isFeatured ? `${p.name} unmarked as featured` : `${p.name} marked featured`,
                      )
                    }
                  >
                    <Sparkles size={18} color={p.isFeatured ? brand.red : brand.muted} fill={p.isFeatured ? "rgba(178,58,40,0.2)" : "none"} />
                  </IconButton>
                </span>
              </Tooltip>
            </Box>
          );
        },
      },
      {
        id: "price",
        header: "Price",
        meta: { align: "right" },
        cell: ({ row }) => (
          <Typography sx={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", fontWeight: 600 }}>{priceRange(row.original)}</Typography>
        ),
      },
      {
        accessorKey: "variantCount",
        header: "Variants",
        meta: { align: "right", hideOnMobile: true },
        cell: ({ getValue }) => <Typography sx={{ fontVariantNumeric: "tabular-nums" }}>{getValue<number>()}</Typography>,
      },
      {
        accessorKey: "isAvailable",
        header: "Available",
        meta: { align: "center" },
        cell: ({ row }) => {
          const p = row.original;
          return (
            <Switch
              checked={p.isAvailable}
              disabled={busy}
              slotProps={{ input: { "aria-label": `${p.name} available` } }}
              onChange={(_, available) =>
                run(
                  () => setProductAvailabilityAction({ id: p.id, available }),
                  available ? `${p.name} is available` : `${p.name} marked unavailable`,
                )
              }
            />
          );
        },
      },
      {
        id: "actions",
        header: "Actions",
        meta: { align: "right", width: 110 },
        cell: ({ row }) => {
          const p = row.original;
          return (
            <Box sx={{ display: "inline-flex", gap: 0.5 }}>
              <Tooltip title="Edit">
                <IconButton size="small" component={Link} href={`/admin/products/${p.id}`} aria-label={`Edit ${p.name}`}>
                  <Pencil size={16} />
                </IconButton>
              </Tooltip>
              <Tooltip title="Delete">
                <span>
                  <IconButton size="small" aria-label={`Delete ${p.name}`} disabled={busy} onClick={() => setToDelete(p)} sx={{ color: "error.main" }}>
                    <Trash2 size={16} />
                  </IconButton>
                </span>
              </Tooltip>
            </Box>
          );
        },
      },
    ],
    [busy],
  );

  const filtered = !!(filter.search || filter.categoryId || filter.status !== "all");

  return (
    <Box sx={{ maxWidth: 1240 }}>
      <PageHeader
        overline="Catalog"
        title="Products"
        description="Menu items and their portion variants. Prices here are what the POS charges; past orders keep their own prices."
        actions={
          total > 0 ? (
            <Button component={Link} href="/admin/products/new" variant="contained" startIcon={<Plus size={18} />}>
              Add product
            </Button>
          ) : null
        }
      />

      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.5, mb: 2 }}>
        <TextField
          size="small"
          placeholder="Search products"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          sx={{ flex: "1 1 240px", maxWidth: 360, bgcolor: "background.paper" }}
          slotProps={{
            htmlInput: { "aria-label": "Search products", maxLength: 80 },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <Search size={16} />
                </InputAdornment>
              ),
            },
          }}
        />
        <TextField
          select
          size="small"
          label="Category"
          value={filter.categoryId ?? ""}
          onChange={(e) => go({ categoryId: e.target.value === "" ? null : Number(e.target.value) })}
          sx={{ minWidth: 180, bgcolor: "background.paper" }}
        >
          <MenuItem value="">All categories</MenuItem>
          {categories.map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          size="small"
          label="Status"
          value={filter.status}
          onChange={(e) => go({ status: e.target.value as Status })}
          sx={{ minWidth: 160, bgcolor: "background.paper" }}
        >
          <MenuItem value="all">All</MenuItem>
          <MenuItem value="available">Available</MenuItem>
          <MenuItem value="unavailable">Unavailable</MenuItem>
        </TextField>
      </Box>

      <Box sx={{ height: 4, mb: 1 }}>{navigating ? <LinearProgress aria-label="Updating list" /> : null}</Box>

      <DataTable
        ariaLabel="Products"
        columns={columns}
        data={rows}
        getRowId={(r) => String(r.id)}
        rowSx={(r) => (r.isAvailable ? undefined : { "& td": { color: "text.secondary" }, "& img": { opacity: 0.5 } })}
        emptyState={
          <EmptyState
            filtered={filtered}
            onClear={() => {
              setSearch("");
              go({ search: "", categoryId: null, status: "all" });
            }}
          />
        }
      />

      <ConfirmDialog
        open={toDelete !== null}
        title="Delete product?"
        tone="danger"
        confirmLabel="Delete"
        loading={busy}
        message={`${toDelete?.name ?? "This product"} and its variants will be removed from the menu. Past orders and reports are not affected.`}
        onClose={() => setToDelete(null)}
        onConfirm={() => {
          const p = toDelete;
          if (!p) return;
          run(() => deleteProductAction({ id: p.id }), `${p.name} deleted`, () => setToDelete(null));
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
