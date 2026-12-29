"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import MenuItem from "@mui/material/MenuItem";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { Pencil, Plus, Sparkles, Star, Trash2, UtensilsCrossed } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import DataTable from "@/components/admin/DataTable";
import PageHeader from "@/components/admin/PageHeader";
import { formatBDT } from "@/lib/money";
import type { ActionResult } from "@/server/action";
import type { ProductListRow } from "@/server/catalog/products";
import { ui } from "@/theme/tokens";
import FilterBar from "@/components/admin/FilterBar";
import IconAction from "@/components/admin/IconAction";
import Thumb from "@/components/admin/Thumb";
import Badge from "@/components/ui/Badge";
import EmptyState from "@/components/ui/EmptyState";
import SearchField from "@/components/ui/SearchField";
import { useToast } from "@/components/ui/Toast";
import { callAction } from "@/lib/call-action";
import { deleteProductAction, setProductAvailabilityAction, setProductFlagsAction } from "./actions";

type Status = "all" | "available" | "unavailable";
type Filter = { search: string; categoryId: number | null; status: Status };
/** "৳100" for whole taka, "৳99.50" otherwise. */
const taka = (v: string) => formatBDT(v).replace(/\.00$/, "");
const priceRange = (r: ProductListRow) => (r.priceFrom === r.priceTo ? taka(r.priceFrom) : `${taka(r.priceFrom)} – ${taka(r.priceTo)}`);

export default function ProductsClient({
  rows,
  categories,
  filter,
  total,
}: {
  rows: ProductListRow[];
  categories: { id: number; name: string }[];
  filter: Filter;
  total: number;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [navigating, startNav] = useTransition();
  const [busy, startBusy] = useTransition();
  const [search, setSearch] = useState(filter.search);
  const [toDelete, setToDelete] = useState<ProductListRow | null>(null);
  const toast = useToast();

  const go = (next: Partial<Filter>) => {
    const f = { ...filter, search, ...next };
    const params = new URLSearchParams();
    if (f.search.trim()) params.set("q", f.search.trim());
    if (f.categoryId) params.set("category", String(f.categoryId));
    if (f.status !== "all") params.set("status", f.status);
    const qs = params.toString();
    startNav(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };

  // Debounce the search box into the URL.
  useEffect(() => {
    if (search === filter.search) return;
    const t = setTimeout(() => go({ search }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `go` closes over the latest filter
  }, [search]);

  const run = useCallback(
    <T,>(action: () => Promise<ActionResult<T>>, success: string, after?: () => void) =>
      startBusy(async () => {
        const result = await callAction(action);
        toast(result.ok ? { severity: "success", message: success } : { severity: "error", message: result.error });
        after?.();
      }),
    [toast],
  );

  const columns = useMemo<ColumnDef<ProductListRow>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Name",
        cell: ({ row }) => {
          const p = row.original;
          return (
            <Thumb src={p.image} name={p.name} category={p.categoryName}>
              <Typography
                component={Link}
                href={`/admin/products/${p.id}`}
                sx={{ fontWeight: 700, color: "inherit", textDecoration: "none", "&:hover": { textDecoration: "underline" } }}
              >
                {p.name}
              </Typography>
              {p.isAvailable ? null : (
                <Box sx={{ mt: 0.25 }}>
                  <Badge>Off the menu</Badge>
                </Box>
              )}
            </Thumb>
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
        header: "Highlight",
        meta: { align: "center", width: 104, hideOnMobile: true },
        cell: ({ row }) => {
          const p = row.original;
          return (
            <Box sx={{ display: "inline-flex", gap: 0.25 }}>
              <IconAction
                title={p.isPopular ? "Popular: tap to unmark" : "Mark as popular"}
                label={`${p.isPopular ? "Unmark" : "Mark"} ${p.name} as popular`}
                pressed={p.isPopular}
                disabled={busy}
                icon={<Star size={18} color={p.isPopular ? ui.accent : undefined} fill={p.isPopular ? ui.accent : "none"} />}
                onClick={() => run(() => setProductFlagsAction({ id: p.id, isPopular: !p.isPopular }), p.isPopular ? `${p.name} unmarked as popular` : `${p.name} marked popular`)}
              />
              <IconAction
                title={p.isFeatured ? "Featured: tap to unmark" : "Mark as featured"}
                label={`${p.isFeatured ? "Unmark" : "Mark"} ${p.name} as featured`}
                pressed={p.isFeatured}
                disabled={busy}
                icon={<Sparkles size={18} color={p.isFeatured ? ui.primary : undefined} fill={p.isFeatured ? ui.primarySoft : "none"} />}
                onClick={() => run(() => setProductFlagsAction({ id: p.id, isFeatured: !p.isFeatured }), p.isFeatured ? `${p.name} unmarked as featured` : `${p.name} marked featured`)}
              />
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
        header: "Sizes",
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
        header: "",
        meta: { align: "right", width: 110 },
        cell: ({ row }) => {
          const p = row.original;
          return (
            <Box sx={{ display: "inline-flex", gap: 0.5 }}>
              <IconAction title="Edit" label={`Edit ${p.name}`} href={`/admin/products/${p.id}`} icon={<Pencil size={17} />} />
              <IconAction title="Delete" label={`Delete ${p.name}`} danger disabled={busy} onClick={() => setToDelete(p)} icon={<Trash2 size={17} />} />
            </Box>
          );
        },
      },
    ],
    [busy, run],
  );

  const filtered = !!(filter.search || filter.categoryId || filter.status !== "all");

  return (
    <>
      <PageHeader
        title="Products"
        description="What the till sells, with its sizes and prices. Past orders keep the prices they were sold at."
        actions={
          total > 0 ? (
            <Button component={Link} href="/admin/products/new" variant="contained" startIcon={<Plus size={18} />}>
              Add product
            </Button>
          ) : null
        }
      />

      <FilterBar label="products" loading={navigating}>
        <SearchField value={search} onChange={setSearch} placeholder="Search products" />
        <TextField
          select
          label="Category"
          value={filter.categoryId ?? ""}
          onChange={(e) => go({ categoryId: e.target.value === "" ? null : Number(e.target.value) })}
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
          label="Status"
          value={filter.status}
          onChange={(e) => go({ status: e.target.value as Status })}
        >
          <MenuItem value="all">All</MenuItem>
          <MenuItem value="available">Available</MenuItem>
          <MenuItem value="unavailable">Unavailable</MenuItem>
        </TextField>
      </FilterBar>


      <DataTable
        ariaLabel="Products"
        columns={columns}
        data={rows}
        getRowId={(r) => String(r.id)}
        rowSx={(r) => (r.isAvailable ? undefined : { "& td": { color: "text.secondary" }, "& img": { opacity: 0.5 } })}
        emptyState={
          filtered ? (
            <EmptyState
              icon={<UtensilsCrossed size={24} />}
              title="No products match these filters"
              action={
                <Button
                  variant="outlined"
                  onClick={() => {
                    setSearch("");
                    go({ search: "", categoryId: null, status: "all" });
                  }}
                >
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={<UtensilsCrossed size={24} />}
              title="No products yet"
              hint="Add what you sell, for example Crispy Chicken Wings in 5, 8 and 10 pieces."
              action={
                <Button component={Link} href="/admin/products/new" variant="contained" startIcon={<Plus size={18} />}>
                  Add product
                </Button>
              }
            />
          )
        }
      />

      <ConfirmDialog
        open={toDelete !== null}
        title={`Delete ${toDelete?.name ?? "product"}?`}
        tone="danger"
        confirmLabel="Delete"
        loading={busy}
        message="It leaves the menu with all its sizes. Past orders and reports are not affected."
        onClose={() => setToDelete(null)}
        onConfirm={() => {
          const p = toDelete;
          if (!p) return;
          run(() => deleteProductAction({ id: p.id }), `${p.name} deleted`, () => setToDelete(null));
        }}
      />
    </>
  );
}
