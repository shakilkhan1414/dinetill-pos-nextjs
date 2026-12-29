"use client";

import { useMemo } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import { Download, LineChart } from "lucide-react";
import DataTable from "@/components/admin/DataTable";
import PageHeader from "@/components/admin/PageHeader";
import DateRangeFilter from "@/components/dashboard/DateRangeFilter";
import type { DashboardPreset } from "@/components/dashboard/range";
import { formatBDT } from "@/lib/money";
import type { EmployeePerformance, PerformanceRow } from "@/server/employees/performance";
import EmptyState from "@/components/ui/EmptyState";

type Props = {
  data: EmployeePerformance;
  preset: DashboardPreset;
  from: string;
  to: string;
  label: string;
  exportHref: string;
};

const num = (v: string | number) => <span style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{v}</span>;

/** Sales, discounts, refunds, voids (and cash difference, financial only) per cashier. */
export default function PerformanceClient({ data, preset, from, to, label, exportHref }: Props) {
  const columns = useMemo<ColumnDef<PerformanceRow>[]>(() => {
    const cols: ColumnDef<PerformanceRow>[] = [
      { id: "name", header: "Employee", cell: ({ row }) => <Typography sx={{ fontWeight: 700 }}>{row.original.name}</Typography> },
      { id: "orders", header: "Orders", meta: { align: "right" }, cell: ({ row }) => num(row.original.orders) },
      { id: "sales", header: "Sales", meta: { align: "right" }, cell: ({ row }) => num(formatBDT(row.original.sales)) },
      { id: "pieces", header: "Pieces sold", meta: { align: "right" }, cell: ({ row }) => num(row.original.pieces) },
      { id: "avg", header: "Avg order", meta: { align: "right", hideOnMobile: true }, cell: ({ row }) => num(formatBDT(row.original.avgOrderValue)) },
      { id: "discounts", header: "Discounts", meta: { align: "right", hideOnMobile: true }, cell: ({ row }) => num(formatBDT(row.original.discounts)) },
      {
        id: "refunds",
        header: "Refunds",
        meta: { align: "right", hideOnMobile: true },
        cell: ({ row }) => num(`${row.original.refundCount} · ${formatBDT(row.original.refundAmount)}`),
      },
      { id: "voids", header: "Voids", meta: { align: "right", hideOnMobile: true }, cell: ({ row }) => num(row.original.voids) },
    ];
    if (data.financial) {
      cols.push({
        id: "cash",
        header: "Cash difference",
        meta: { align: "right", hideOnMobile: true },
        cell: ({ row }) => {
          const d = row.original.cashDifference ?? "0.00";
          return <Box component="span" sx={{ color: Number(d) < 0 ? "error.main" : "text.primary", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{formatBDT(d)}</Box>;
        },
      });
    }
    return cols;
  }, [data.financial]);

  return (
    <>
      <PageHeader
        title="Performance"
        back={{ href: "/admin/employees", label: "Employees" }}
        description="What each cashier sold, discounted, refunded and cancelled."
        actions={
          <Button component="a" href={exportHref} variant="contained" startIcon={<Download size={16} />}>Export CSV</Button>
        }
      />
      <Box sx={{ mb: 2 }}>
        <DateRangeFilter preset={preset} from={from} to={to} label={label} />
      </Box>
      <DataTable
        ariaLabel="Employee performance"
        columns={columns}
        data={data.rows}
        getRowId={(r) => String(r.userId)}
        emptyState={<EmptyState icon={<LineChart size={24} />} title="No activity in this period" hint="Each cashier's sales show up here." />}
      />
    </>
  );
}
