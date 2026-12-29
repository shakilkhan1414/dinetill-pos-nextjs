"use client";

import { useMemo, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import { Store, Wallet } from "lucide-react";
import DataTable from "@/components/admin/DataTable";
import PageHeader from "@/components/admin/PageHeader";
import DateRangeFilter from "@/components/dashboard/DateRangeFilter";
import type { DashboardPreset } from "@/components/dashboard/range";
import { formatBDT } from "@/lib/money";
import { type RegisterUrlState, type SessionStatusKey } from "@/server/register/schemas";
import type { RegisterAdminRow, SessionSummary } from "@/server/register/sessions";
import Pager from "@/components/admin/Pager";
import Badge from "@/components/ui/Badge";
import EmptyState from "@/components/ui/EmptyState";
import Segmented from "@/components/ui/Segmented";
import { DifferenceText } from "./CloseShiftDialog";
import TillsDialog from "./TillsDialog";

const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" });
export const fmtDateTime = (d: Date | string) => dateTime.format(new Date(d));
const dayFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Dhaka" });

export function SessionStatusChip({ status }: { status: SessionStatusKey }) {
  return status === "OPEN" ? <Badge tone="good">Open</Badge> : <Badge>Closed</Badge>;
}

type Props = {
  rows: SessionSummary[];
  tills: RegisterAdminRow[];
  total: number;
  state: Pick<RegisterUrlState, "status" | "page" | "pageSize">;
  preset: DashboardPreset;
  from: string;
  to: string;
  label: string;
};

/** Daily cash: one row per day the drawer was opened — opening cash, expected, counted and the difference. */
export default function RegisterClient({ rows, tills, total, state, preset, from, to, label }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const [navigating, startNav] = useTransition();
  const [tillsOpen, setTillsOpen] = useState(false);

  const rangeParams = () => {
    const qs = new URLSearchParams({ preset });
    if (preset === "custom") {
      qs.set("from", from);
      qs.set("to", to);
    }
    return qs;
  };
  const go = (next: { status?: SessionStatusKey | null; page?: number; pageSize?: number }) => {
    const qs = rangeParams();
    const s = next.status === undefined ? state.status : next.status;
    if (s) qs.set("status", s);
    const size = next.pageSize ?? state.pageSize;
    if (size !== 25) qs.set("pageSize", String(size));
    const page = next.page ?? 1;
    if (page > 1) qs.set("page", String(page));
    startNav(() => router.push(`${pathname}?${qs.toString()}`, { scroll: false }));
  };

  const columns = useMemo<ColumnDef<SessionSummary>[]>(
    () => [
      {
        id: "day",
        header: "Day",
        cell: ({ row }) => (
          <Box>
            <Typography sx={{ fontWeight: 700, whiteSpace: "nowrap" }}>{dayFmt.format(new Date(row.original.openedAt))}</Typography>
            <Typography variant="caption" sx={{ color: "text.secondary", whiteSpace: "nowrap" }}>
              {row.original.registerName}, {row.original.userName}
            </Typography>
          </Box>
        ),
      },
      {
        id: "opening",
        header: "Opening cash",
        meta: { align: "right" },
        cell: ({ row }) => (
          <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
            {formatBDT(row.original.openingBalance)}
          </Typography>
        ),
      },
      { id: "status", header: "Status", cell: ({ row }) => <SessionStatusChip status={row.original.status} /> },
      {
        id: "expected",
        header: "Expected cash",
        meta: { align: "right" },
        cell: ({ row }) => (
          <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", fontWeight: 600 }}>
            {formatBDT(row.original.expectedBalance)}
            {row.original.status === "OPEN" ? (
              <Typography component="span" variant="caption" sx={{ display: "block", color: "text.secondary" }}>
                so far
              </Typography>
            ) : null}
          </Typography>
        ),
      },
      {
        id: "counted",
        header: "Counted",
        meta: { align: "right", hideOnMobile: true },
        cell: ({ row }) => (
          <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
            {row.original.countedBalance ? formatBDT(row.original.countedBalance) : "—"}
          </Typography>
        ),
      },
      {
        id: "difference",
        header: "Difference",
        meta: { align: "right" },
        cell: ({ row }) =>
          row.original.difference ? <DifferenceText value={row.original.difference} size={14} /> : <Typography variant="body2">—</Typography>,
      },
    ],
    [],
  );

  return (
    <>
      <PageHeader
        title="Daily cash"
        description="Every day at the till: the cash it started with, what should be in the drawer, and what was counted."
        actions={
          <Button variant="outlined" startIcon={<Store size={18} />} onClick={() => setTillsOpen(true)}>
            Tills
          </Button>
        }
      />
      <TillsDialog tills={tills} open={tillsOpen} onClose={() => setTillsOpen(false)} />

      <Box sx={{ mb: 2 }}>
        <DateRangeFilter preset={preset} from={from} to={to} label={label} keep={state.status ? { status: state.status } : undefined} />
      </Box>

      <Box sx={{ mb: 2 }}>
        <Segmented
          ariaLabel="Show"
          value={state.status ?? "ALL"}
          onChange={(v) => go({ status: v === "ALL" ? null : v })}
          options={[
            { value: "ALL", label: "All days" },
            { value: "OPEN", label: "Open" },
            { value: "CLOSED", label: "Closed" },
          ]}
        />
      </Box>

      <Box sx={{ opacity: navigating ? 0.6 : 1, transition: "opacity 120ms" }}>
        <DataTable
          ariaLabel="Daily cash"
          columns={columns}
          data={rows}
          getRowId={(r) => String(r.id)}
          onRowClick={(r) => router.push(`/admin/register/${r.id}`)}
          rowLabel={(r) => `Open the day of ${dayFmt.format(new Date(r.openedAt))}`}
          emptyState={<EmptyState icon={<Wallet size={24} />} title="No days in this period" hint="A day appears here once a cashier starts it at the till." />}
        />
        <Pager total={total} page={state.page} pageSize={state.pageSize} onPage={(page) => go({ page })} onPageSize={(pageSize) => go({ pageSize })} />
      </Box>
    </>
  );
}
