"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { Banknote, ChevronLeft, Download, Percent, ReceiptText, RotateCcw, TrendingUp, Utensils } from "lucide-react";
import DataTable from "@/components/admin/DataTable";
import PageHeader from "@/components/admin/PageHeader";
import DateRangeFilter from "@/components/dashboard/DateRangeFilter";
import KpiCard from "@/components/dashboard/KpiCard";
import type { DashboardPreset } from "@/components/dashboard/range";
import { exportUrlForRange, filterProducts, formatVariantLine, groupByCategory, type ExportFormat } from "@/components/reports/item-report";
import { formatBDT } from "@/lib/money";
import { LINE_SALES_NOTE } from "@/server/reports/export/columns";
import type { CategoryRow, ItemSalesReport, ProductRow } from "@/server/reports/item-sales";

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
    <Box component="section" sx={{ mt: { xs: 3.5, md: 4 } }}>
      <Typography component="h2" variant="overline" sx={{ display: "block", color: "text.secondary", mb: 1.25, lineHeight: 1.6 }}>
        {title}
      </Typography>
      {children}
    </Box>
  );
}

function TopList({ title, items, empty }: { title: string; items: { key: string; name: string; detail: string }[]; empty: string }) {
  return (
    <Paper variant="outlined" component="section" aria-label={title} sx={{ p: 2.25 }}>
      <Typography component="h3" sx={{ fontWeight: 700, fontSize: 16, mb: 1 }}>
        {title}
      </Typography>
      {items.length === 0 ? (
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          {empty}
        </Typography>
      ) : (
        <Box component="ol" sx={{ m: 0, pl: 2.5, display: "grid", gap: 0.75 }}>
          {items.map((i) => (
            <li key={i.key}>
              <Typography component="span" sx={{ fontWeight: 600 }}>
                {i.name}
              </Typography>
              <Typography component="span" variant="body2" sx={{ color: "text.secondary" }}>
                {" — "}
                {i.detail}
              </Typography>
            </li>
          ))}
        </Box>
      )}
    </Paper>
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
    <Box sx={{ maxWidth: 1360 }}>
      <Button component={Link} href="/admin/reports" size="small" startIcon={<ChevronLeft size={16} />} sx={{ mb: 1, ml: -1 }}>
        All reports
      </Button>
      <PageHeader
        overline="Reports"
        title="Item Sales Report"
        description="Pieces and revenue by product for paid orders, net of refunds."
        actions={[exportBtn("xlsx", "Excel"), exportBtn("csv", "CSV"), exportBtn("pdf", "PDF")]}
      />
      <DateRangeFilter key={`${preset}:${from}:${to}`} preset={preset} from={from} to={to} label={label} />

      <Section title="Summary">
        <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)", md: "repeat(3, 1fr)" } }}>
          <KpiCard icon={<ReceiptText size={18} />} label="Orders" value={num(totals.orders)} caption="Paid orders" tone="charcoal" />
          <KpiCard icon={<Utensils size={18} />} label="Pieces sold" value={num(totals.piecesSold)} caption="Net of refunded items" tone="saffron" emphasis />
          <KpiCard icon={<Banknote size={18} />} label="Gross sales" value={formatBDT(totals.grossSales)} caption="Incl. tax" tone="charcoal" />
          <KpiCard icon={<Percent size={18} />} label="Discounts" value={formatBDT(totals.discounts)} caption="Item + order discounts" tone="saffron" />
          <KpiCard icon={<RotateCcw size={18} />} label="Refunds" value={formatBDT(totals.refunds)} caption="Issued in this period" tone="red" />
          <KpiCard icon={<TrendingUp size={18} />} label="Net sales" value={formatBDT(totals.netSales)} caption="Sales − tax − refunds" tone="green" />
        </Box>
      </Section>

      {empty ? (
        <Paper variant="outlined" sx={{ mt: 4, p: 4, textAlign: "center" }}>
          <Typography sx={{ fontWeight: 700 }}>No sales in this period</Typography>
          <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5 }}>
            Paid orders will show up here. Try a wider date range.
          </Typography>
        </Paper>
      ) : null}

      <Section title="Best sellers & slow movers">
        <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", md: "repeat(3, 1fr)" } }}>
          <TopList
            title="Best sellers · pieces"
            empty="No items counted in pieces were sold in this period."
            items={report.bestByPieces.map((r) => ({ key: rowId(r), name: productName(r), detail: `${num(r.pieces)} pieces` }))}
          />
          <TopList
            title="Best sellers · net sales"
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
          emptyState={<Typography sx={{ p: 3, color: "text.secondary" }}>No category sales in this period.</Typography>}
        />
        <LineSalesNote />
      </Section>

      <Section title="Pieces by product">
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.5, mb: 2 }}>
          <TextField
            size="small"
            label="Search products"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            sx={{ minWidth: 240 }}
          />
          <TextField select size="small" label="Sort by" value={sortKey} onChange={(e) => setSortKey(e.target.value as SortKey)} sx={{ minWidth: 150 }}>
            {SORTS.map((s) => (
              <MenuItem key={s.key} value={s.key}>
                {s.label}
              </MenuItem>
            ))}
          </TextField>
          <Button variant="outlined" onClick={() => setDesc((d) => !d)} aria-label={desc ? "Sorted descending" : "Sorted ascending"}>
            {desc ? "High to low" : "Low to high"}
          </Button>
        </Box>
        {groups.length === 0 ? (
          <Paper variant="outlined" sx={{ p: 3, textAlign: "center", color: "text.secondary" }}>
            {query.trim() ? "No products match your search." : "No products sold in this period."}
          </Paper>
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
    </Box>
  );
}

function LineSalesNote() {
  return (
    <Typography variant="caption" component="p" sx={{ color: "text.secondary", fontStyle: "italic", mt: 1 }}>
      {LINE_SALES_NOTE}
    </Typography>
  );
}
