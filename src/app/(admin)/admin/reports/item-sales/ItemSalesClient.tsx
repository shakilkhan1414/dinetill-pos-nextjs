"use client";

import { useMemo, useState, type ReactNode } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { Banknote, Download, Percent, ReceiptText, RotateCcw, TrendingUp, Utensils } from "lucide-react";
import DataTable from "@/components/admin/DataTable";
import PageHeader from "@/components/admin/PageHeader";
import DateRangeFilter from "@/components/dashboard/DateRangeFilter";
import type { DashboardPreset } from "@/components/dashboard/range";
import { exportUrlForRange, filterProducts, formatVariantLine, groupByCategory, type ExportFormat } from "@/components/reports/item-report";
import { formatBDT } from "@/lib/money";
import { LINE_SALES_NOTE } from "@/server/reports/export/columns";
import type { CategoryRow, ItemSalesReport, ProductRow } from "@/server/reports/item-sales";
import FilterBar from "@/components/admin/FilterBar";
import EmptyState from "@/components/ui/EmptyState";
import Panel from "@/components/ui/Panel";
import SearchField from "@/components/ui/SearchField";
import StatTile, { StatGrid } from "@/components/ui/StatTile";
import { tabular, ui } from "@/theme/tokens";

type SortKey = "pieces" | "netRevenue" | "orders" | "netQuantity" | "name";

const SORTS: { key: SortKey; label: string }[] = [
  { key: "pieces", label: "Pieces" },
  { key: "netRevenue", label: "Net sales" },
  { key: "orders", label: "Orders" },
  { key: "netQuantity", label: "Net quantity" },
  { key: "name", label: "Name" },
];

function sortValue(r: ProductRow, key: SortKey): number | string {
  if (key === "name") return `${r.productName} ${r.variantName}`.toLowerCase();
  if (key === "netRevenue") return Number(r.netRevenue);
  return r[key];
}

const num = (n: number) => n.toLocaleString("en-US");
const rowId = (r: ProductRow) => `${r.productId ?? "x"}:${r.variantId ?? "x"}:${r.productName}:${r.variantName}`;

const productColumns: ColumnDef<ProductRow>[] = [
  {
    id: "item",
    header: "Item",
    cell: ({ row }) => (
      <Box>
        <Typography sx={{ fontWeight: 600 }}>{row.original.productName}</Typography>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          {formatVariantLine(row.original)}
        </Typography>
      </Box>
    ),
  },
  { id: "orders", header: "Orders", meta: { align: "right", hideOnMobile: true }, cell: ({ row }) => num(row.original.orders) },
  {
    id: "net",
    header: "Net qty",
    meta: { align: "right", hideOnMobile: true },
    cell: ({ row }) => `${num(row.original.netQuantity)}${row.original.refundedQty ? ` (${num(row.original.refundedQty)} refunded)` : ""}`,
  },
  { id: "pieces", header: "Pieces", meta: { align: "right" }, cell: ({ row }) => num(row.original.pieces) },
  { id: "gross", header: "Line sales", meta: { align: "right", hideOnMobile: true }, cell: ({ row }) => formatBDT(row.original.grossRevenue) },
  { id: "refunds", header: "Refunds", meta: { align: "right", hideOnMobile: true }, cell: ({ row }) => formatBDT(row.original.refunds) },
  { id: "netRevenue", header: "Net sales", meta: { align: "right" }, cell: ({ row }) => formatBDT(row.original.netRevenue) },
];

const categoryColumns: ColumnDef<CategoryRow>[] = [
  { id: "cat", header: "Category", cell: ({ row }) => <Typography sx={{ fontWeight: 600 }}>{row.original.categoryName}</Typography> },
  { id: "orders", header: "Orders", meta: { align: "right", hideOnMobile: true }, cell: ({ row }) => num(row.original.orders) },
  { id: "net", header: "Net qty", meta: { align: "right", hideOnMobile: true }, cell: ({ row }) => num(row.original.netQuantity) },
  { id: "pieces", header: "Pieces", meta: { align: "right" }, cell: ({ row }) => num(row.original.pieces) },
  { id: "gross", header: "Line sales", meta: { align: "right", hideOnMobile: true }, cell: ({ row }) => formatBDT(row.original.grossRevenue) },
  { id: "refunds", header: "Refunds", meta: { align: "right", hideOnMobile: true }, cell: ({ row }) => formatBDT(row.original.refunds) },
  { id: "netRevenue", header: "Net sales", meta: { align: "right" }, cell: ({ row }) => formatBDT(row.original.netRevenue) },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box component="section" sx={{ mt: 3 }}>
      <Typography component="h2" sx={{ mb: 1.25, fontSize: 16.5, fontWeight: 700 }}>
        {title}
      </Typography>
      {children}
    </Box>
  );
}

function TopList({ title, items, empty }: { title: string; items: { key: string; name: string; detail: string }[]; empty: string }) {
  return (
    <Panel title={title}>
      {items.length === 0 ? (
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          {empty}
        </Typography>
      ) : (
        <Box component="ol" sx={{ m: 0, p: 0, listStyle: "none", display: "grid", gap: 1 }}>
          {items.map((i, n) => (
            <Box component="li" key={i.key} sx={{ display: "flex", alignItems: "baseline", gap: 1.25, fontSize: 14.5 }}>
              <Box component="span" aria-hidden sx={{ width: 16, flexShrink: 0, color: ui.muted, ...tabular }}>
                {n + 1}
              </Box>
              <Box component="span" sx={{ flex: 1, minWidth: 0, fontWeight: 600 }}>
                {i.name}
              </Box>
              <Box component="span" sx={{ color: ui.muted, whiteSpace: "nowrap", ...tabular }}>
                {i.detail}
              </Box>
            </Box>
          ))}
        </Box>
      )}
    </Panel>
  );
}

const productName = (r: { productName: string; variantName: string }) => `${r.productName} (${r.variantName})`;

export default function ItemSalesClient({
  report,
  preset,
  from,
  to,
  label,
}: {
  report: ItemSalesReport;
  preset: DashboardPreset;
  from: string;
  to: string;
  label: string;
}) {
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("pieces");
  const [desc, setDesc] = useState(true);
  const { totals } = report;

  const groups = useMemo(() => {
    const rows = filterProducts(report.products, query);
    const dir = desc ? -1 : 1;
    const sorted = [...rows].sort((a, b) => {
      const x = sortValue(a, sortKey);
      const y = sortValue(b, sortKey);
      return (x < y ? -1 : x > y ? 1 : 0) * dir;
    });
    return groupByCategory(sorted);
  }, [report.products, query, sortKey, desc]);

  const exportBtn = (format: ExportFormat, text: string) => (
    <Button key={format} component="a" href={exportUrlForRange(from, to, format)} download variant="outlined" startIcon={<Download size={16} />}>
      {text}
    </Button>
  );

  const empty = report.products.length === 0 && Number(totals.orders) === 0;

  return (
    <>
      <PageHeader
        title="Item sales"
        back={{ href: "/admin/reports", label: "All reports" }}
        description="Pieces and revenue by product for paid orders, net of refunds."
        actions={[exportBtn("xlsx", "Excel"), exportBtn("csv", "CSV"), exportBtn("pdf", "PDF")]}
      />
      <DateRangeFilter key={`${preset}:${from}:${to}`} preset={preset} from={from} to={to} label={label} />

      <Section title="Summary">
        <StatGrid min={210}>
          <StatTile icon={<ReceiptText size={16} />} label="Orders" value={num(totals.orders)} caption="Paid orders" />
          <StatTile icon={<Utensils size={16} />} label="Pieces sold" value={num(totals.piecesSold)} caption="Net of refunded items" />
          <StatTile icon={<Banknote size={16} />} label="Gross sales" value={formatBDT(totals.grossSales)} caption="Incl. tax" />
          <StatTile icon={<Percent size={16} />} label="Discounts" value={formatBDT(totals.discounts)} caption="Item + order discounts" />
          <StatTile icon={<RotateCcw size={16} />} label="Refunds" value={formatBDT(totals.refunds)} caption="Issued in this period" />
          <StatTile icon={<TrendingUp size={16} />} label="Net sales" value={formatBDT(totals.netSales)} caption="Sales − tax − refunds" tone="good" />
        </StatGrid>
      </Section>

      {empty ? (
        <Panel sx={{ mt: 2 }}>
          <EmptyState icon={<ReceiptText size={24} />} title="No sales in this period" hint="Paid orders show up here. Try a wider date range." />
        </Panel>
      ) : null}

      <Section title="Best sellers and slow movers">
        <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", md: "repeat(3, 1fr)" } }}>
          <TopList
            title="Best sellers by pieces"
            empty="No items counted in pieces were sold in this period."
            items={report.bestByPieces.map((r) => ({ key: rowId(r), name: productName(r), detail: `${num(r.pieces)} pieces` }))}
          />
          <TopList
            title="Best sellers by net sales"
            empty="No sales in this period."
            items={report.bestByRevenue.map((r) => ({ key: rowId(r), name: productName(r), detail: formatBDT(r.netRevenue) }))}
          />
          <TopList
            title="Slow movers"
            empty="No sellable products."
            items={report.slowMovers.map((r) => ({
              key: `${r.productId}:${r.variantId}`,
              name: productName(r),
              detail: `${num(r.netQuantity)} sold`,
            }))}
          />
        </Box>
      </Section>

      <Section title="By category">
        <DataTable
          ariaLabel="Category rollup"
          columns={categoryColumns}
          data={report.categories}
          getRowId={(r) => r.categoryName}
          emptyState={<EmptyState compact title="No category sales in this period" />}
        />
        <LineSalesNote />
      </Section>

      <Section title="Pieces by product">
        <FilterBar label="products">
          <SearchField value={query} onChange={setQuery} placeholder="Search products" />
          <TextField select label="Sort by" value={sortKey} onChange={(e) => setSortKey(e.target.value as SortKey)}>
            {SORTS.map((s) => (
              <MenuItem key={s.key} value={s.key}>
                {s.label}
              </MenuItem>
            ))}
          </TextField>
          <Button variant="outlined" onClick={() => setDesc((d) => !d)} aria-label={desc ? "Sorted descending" : "Sorted ascending"}>
            {desc ? "High to low" : "Low to high"}
          </Button>
        </FilterBar>
        {groups.length === 0 ? (
          <Panel>
            <EmptyState compact title={query.trim() ? "No products match" : "No products sold in this period"} />
          </Panel>
        ) : (
          <Box sx={{ display: "grid", gap: 2.5 }}>
            {groups.map((g) => (
              <Box key={g.category}>
                <Typography component="h3" sx={{ fontWeight: 700, mb: 0.75 }}>
                  {g.category}
                </Typography>
                <DataTable ariaLabel={`${g.category} products`} columns={productColumns} data={g.rows} getRowId={rowId} />
              </Box>
            ))}
          </Box>
        )}
        {groups.length > 0 ? <LineSalesNote /> : null}
      </Section>
    </>
  );
}

function LineSalesNote() {
  return (
    <Typography variant="caption" component="p" sx={{ color: "text.secondary", mt: 1 }}>
      {LINE_SALES_NOTE}
    </Typography>
  );
}
