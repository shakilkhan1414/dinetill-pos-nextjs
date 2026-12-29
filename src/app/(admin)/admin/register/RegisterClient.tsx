"use client";

import { PAGE_SIZE_OPTIONS } from "@/lib/page-size";
import { useMemo, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import LinearProgress from "@mui/material/LinearProgress";
import MenuItem from "@mui/material/MenuItem";
import TablePagination from "@mui/material/TablePagination";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { Wallet } from "lucide-react";
import DataTable from "@/components/admin/DataTable";
import PageHeader from "@/components/admin/PageHeader";
import DateRangeFilter from "@/components/dashboard/DateRangeFilter";
import type { DashboardPreset } from "@/components/dashboard/range";
import { formatBDT } from "@/lib/money";
import { type RegisterUrlState, type SessionStatusKey } from "@/server/register/schemas";
import type { SessionSummary } from "@/server/register/sessions";
import { brand } from "@/theme/theme";
import { DifferenceText } from "./CloseShiftDialog";

const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" });
export const fmtDateTime = (d: Date | string) => dateTime.format(new Date(d));
const dayFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Dhaka" });

export function SessionStatusChip({ status }: { status: SessionStatusKey }) {
  return status === "OPEN" ? (
    <Chip size="small" label="Open" sx={{ bgcolor: "#E7F2E5", color: "#2E6B2A", fontWeight: 700 }} />
  ) : (
    <Chip size="small" label="Closed" sx={{ bgcolor: brand.creamDeep, color: brand.muted, fontWeight: 700 }} />
  );
}

type Props = {
  rows: SessionSummary[];
  total: number;
  state: Pick<RegisterUrlState, "status" | "page" | "pageSize">;
  preset: DashboardPreset;
  from: string;
  to: string;
  label: string;
};

/** Daily cash: one row per day the drawer was opened — opening cash, expected, counted and the difference. */
export default function RegisterClient({ rows, total, state, preset, from, to, label }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const [navigating, startNav] = useTransition();
  const [status, setStatus] = useState(state.status);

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
            <Typography sx={{ fontWeight: 800, whiteSpace: "nowrap" }}>{dayFmt.format(new Date(row.original.openedAt))}</Typography>
            <Typography variant="caption" sx={{ color: "text.secondary", whiteSpace: "nowrap" }}>
              {row.original.closedAt ? `Closed ${fmtDateTime(row.original.closedAt)}` : "Still open"}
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
        cell: ({ row }) => (row.original.difference ? <DifferenceText value={row.original.difference} size={14} /> : <Typography variant="body2">—</Typography>),
      },
    ],
    [],
  );

  const filtered = !!state.status;

  return (
    <Box sx={{ maxWidth: 1360 }}>
      <PageHeader
        overline="Money"
        title="Daily cash"
        description="Each day the cashier starts with the opening cash and ends by counting the drawer. Expected cash = opening + cash sales − cash refunds − cash purchases and expenses paid from the drawer + cash in − cash out."
      />

      <Box sx={{ mb: 2 }}>
        <DateRangeFilter preset={preset} from={from} to={to} label={label} keep={state.status ? { status: state.status } : undefined} />
      </Box>

      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.5, mb: 2, position: "relative" }}>
        <TextField
          select
          size="small"
          label="Status"
          value={status ?? ""}
          onChange={(e) => {
            const v = (e.target.value || null) as SessionStatusKey | null;
            setStatus(v);
            go({ status: v });
          }}
          sx={{ minWidth: 140, bgcolor: "background.paper" }}
        >
          <MenuItem value="">All</MenuItem>
          <MenuItem value="OPEN">Open</MenuItem>
          <MenuItem value="CLOSED">Closed</MenuItem>
        </TextField>
        {filtered ? (
          <Button
            onClick={() => {
              setStatus(null);
              go({ status: null });
            }}
          >
            Clear filter
          </Button>
        ) : null}
        {navigating ? <LinearProgress aria-label="Loading" sx={{ position: "absolute", left: 0, right: 0, bottom: -8, height: 2, borderRadius: 1 }} /> : null}
      </Box>

      <Box sx={{ opacity: navigating ? 0.6 : 1, transition: "opacity 120ms" }}>
        <DataTable
          ariaLabel="Daily cash"
          columns={columns}
          data={rows}
          getRowId={(r) => String(r.id)}
          onRowClick={(r) => router.push(`/admin/register/${r.id}`)}
          rowLabel={(r) => `Open the day of ${dayFmt.format(new Date(r.openedAt))}`}
          emptyState={
            <Box sx={{ display: "grid", justifyItems: "center", gap: 1 }}>
              <Wallet size={40} color={brand.muted} aria-hidden />
              <Typography sx={{ fontWeight: 700 }}>No days in this period</Typography>
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                A day appears here once the cashier starts it on the POS.
              </Typography>
            </Box>
          }
        />
        {total > 0 ? (
          <TablePagination
            component="div"
            count={total}
            page={Math.min(state.page - 1, Math.max(0, Math.ceil(total / state.pageSize) - 1))}
            rowsPerPage={state.pageSize}
            rowsPerPageOptions={PAGE_SIZE_OPTIONS}
            onPageChange={(_, p) => go({ page: p + 1 })}
            onRowsPerPageChange={(e) => go({ pageSize: Number(e.target.value) })}
            labelRowsPerPage="Per page"
          />
        ) : null}
      </Box>
    </Box>
  );
}
