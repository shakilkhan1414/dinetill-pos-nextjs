"use client";

import { useEffect, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import MenuItem from "@mui/material/MenuItem";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableFooter from "@mui/material/TableFooter";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import TableSortLabel from "@mui/material/TableSortLabel";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { Download, FileSearch } from "lucide-react";
import { ALL_PAGE_SIZE } from "@/lib/page-size";
import PageHeader from "@/components/admin/PageHeader";
import DateRangeFilter from "@/components/dashboard/DateRangeFilter";
import type { DashboardPreset } from "@/components/dashboard/range";
import { reportExportUrl, reportQuery, type ReportPageSize } from "@/components/reports/report-query";
import { formatBDT } from "@/lib/money";
import { DHAKA_TZ } from "@/lib/dates";
import type { ColumnKind, ReportCell, ReportColumn, ReportFilter, ReportGroup, ReportResult } from "@/server/reports/framework";
import { ui, srOnly } from "@/theme/tokens";
import FilterBar from "@/components/admin/FilterBar";
import Pager from "@/components/admin/Pager";
import EmptyState from "@/components/ui/EmptyState";
import SearchField from "@/components/ui/SearchField";

dayjs.extend(utc);
dayjs.extend(timezone);

type State = {
  preset: DashboardPreset;
  from: string;
  to: string;
  label: string;
  search: string;
  sort: { key: string; dir: "asc" | "desc" } | null;
  page: number;
  pageSize: ReportPageSize;
  extra: Record<string, string>;
};

const PERIOD_KEYS = new Set(["period", "month", "year"]);
const PRODUCT_KEYS = new Set(["product"]);
const NUMERIC: ColumnKind[] = ["number", "money", "percent"];

function show(kind: ColumnKind, v: ReportCell): string {
  if (v === null || v === "") return "—";
  switch (kind) {
    case "money":
      return Number.isFinite(Number(v)) ? formatBDT(String(v)) : String(v);
    case "number":
      return typeof v === "number" ? v.toLocaleString("en-US", { maximumFractionDigits: 3 }) : String(v);
    case "percent":
      return Number.isFinite(Number(v)) ? `${Number(v).toFixed(2)}%` : String(v);
    case "date": {
      // A calendar day (YYYY-MM-DD); a full instant is shown as its Dhaka day.
      const raw = String(v);
      if (/^\d{4}-\d{2}$/.test(raw)) return dayjs.utc(`${raw}-01`).format("MMMM YYYY");
      const d = raw.includes("T") ? dayjs(raw).tz(DHAKA_TZ) : dayjs.utc(raw);
      return d.isValid() ? d.format("D MMM YYYY") : raw;
    }
    case "datetime": {
      const d = dayjs(String(v));
      return d.isValid() ? d.tz(DHAKA_TZ).format("D MMM YYYY, h:mm A") : String(v);
    }
    default:
      return String(v);
  }
}

const align = (c: ReportColumn) => c.align ?? (NUMERIC.includes(c.kind) ? "right" : "left");

export default function ReportClient({
  report,
  result,
  error,
  warning = null,
  state,
}: {
  report: { slug: string; title: string; description: string; group: ReportGroup; filters: ReportFilter[] };
  result: ReportResult;
  error: string | null;
  /** The requested date range was unusable and the default applies. */
  warning?: string | null;
  state: State;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [navigating, startNav] = useTransition();
  const [search, setSearch] = useState(state.search);

  const query = (next: Partial<State>) => {
    const s = { ...state, search, page: 1, ...next };
    return reportQuery({
      preset: s.preset,
      from: s.from,
      to: s.to,
      search: s.search.trim() || undefined,
      sort: s.sort ?? undefined,
      page: s.page,
      pageSize: s.pageSize,
      extra: s.extra,
    });
  };
  const go = (next: Partial<State>) => startNav(() => router.push(`${pathname}${query(next)}`, { scroll: false }));

  // Debounce the search box into the URL.
  useEffect(() => {
    if (search === state.search) return;
    const t = setTimeout(() => go({ search }), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `go` closes over the latest state
  }, [search]);

  // Carried over when the date range changes (page resets to 1).
  const keep: Record<string, string> = Object.fromEntries(
    Array.from(new URLSearchParams(query({ preset: "today" }).slice(1)).entries()).filter(([k]) => k !== "preset" && k !== "from" && k !== "to"),
  );

  const searchable = result.columns.some((c) => c.kind === "text");
  const filtered = Boolean(state.search || Object.keys(state.extra).length);

  const onSort = (key: string) => {
    const dir = state.sort?.key === key && state.sort.dir === "asc" ? "desc" : "asc";
    go({ sort: { key, dir }, search: state.search });
  };

  const exportBtn = (format: "xlsx" | "csv" | "pdf", text: string) => (
    <Button
      key={format}
      component="a"
      href={reportExportUrl(
        report.slug,
        { from: state.from, to: state.to, search: state.search || undefined, sort: state.sort ?? undefined, extra: state.extra },
        format,
      )}
      download
      variant="outlined"
      startIcon={<Download size={16} />}
      disabled={Boolean(error)}
    >
      {text}
    </Button>
  );

  const headerSx = { bgcolor: ui.sunken, color: ui.muted, fontWeight: 600, fontSize: 13, py: 1.25, whiteSpace: "nowrap" } as const;

  return (
    <>
      <PageHeader
        title={report.title}
        back={{ href: "/admin/reports", label: "All reports" }}
        description={report.description}
        actions={[exportBtn("xlsx", "Excel"), exportBtn("csv", "CSV"), exportBtn("pdf", "PDF")]}
      />

      <Box sx={{ mb: 2 }}>
        <DateRangeFilter
          key={`${state.preset}:${state.from}:${state.to}`}
          preset={state.preset}
          from={state.from}
          to={state.to}
          label={state.label}
          keep={keep}
        />
      </Box>

      {searchable || report.filters.length ? (
        <FilterBar label="report" loading={navigating}>
          {searchable ? <SearchField value={search} onChange={setSearch} placeholder="Search" ariaLabel={`Search ${report.title}`} /> : null}
          {report.filters.map((f) => {
            if (!f.options) return null;
            // Definitions with an "All" choice list it as { value: "" }; others (P&L group by) default to their first option.
            const hasAll = f.options.some((o) => o.value === "");
            return (
              <TextField
                key={f.key}
                select
                label={f.label}
                value={state.extra[f.key] ?? (hasAll ? "" : (f.options[0]?.value ?? ""))}
                onChange={(e) => {
                  const extra = { ...state.extra };
                  if (e.target.value) extra[f.key] = e.target.value;
                  else delete extra[f.key];
                  go({ extra, search: state.search });
                }}
              >
                {f.options.map((o) => (
                  <MenuItem key={o.value || "__all"} value={o.value}>
                    {o.label}
                  </MenuItem>
                ))}
              </TextField>
            );
          })}
          {filtered ? (
            <Button
              onClick={() => {
                setSearch("");
                go({ search: "", extra: {} });
              }}
            >
              Clear filters
            </Button>
          ) : null}
        </FilterBar>
      ) : null}

      {warning ? (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {warning}
        </Alert>
      ) : null}

      {error ? (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {error}
        </Alert>
      ) : null}

      <Box aria-busy={navigating} sx={{ opacity: navigating ? 0.6 : 1, transition: "opacity 120ms" }}>
        <Box role="status" aria-live="polite" sx={srOnly}>
          {navigating ? "Loading report" : `${result.total.toLocaleString("en-US")} ${result.total === 1 ? "row" : "rows"}`}
        </Box>
        <Box
          role="region"
          aria-label={report.title}
          tabIndex={0}
          // Wide reports scroll sideways inside this box, with the first column kept in view.
          sx={{
            overflowX: "auto",
            borderRadius: "16px",
            border: `1px solid ${ui.line}`,
            bgcolor: ui.surface,
            "& tr > :first-of-type:not([colspan])": { position: "sticky", left: 0, zIndex: 1, bgcolor: ui.surface },
            "&& thead tr > :first-of-type, && tfoot tr > :first-of-type": { bgcolor: ui.sunken },
            "& tbody tr:last-child > td": { borderBottom: result.totals ? undefined : 0 },
          }}
        >
          <Table aria-label={report.title} size="small">
            <TableHead>
              <TableRow>
                {result.columns.map((c) => {
                  const active = state.sort?.key === c.key;
                  return (
                    <TableCell key={c.key} align={align(c)} sx={headerSx} sortDirection={active ? state.sort!.dir : false}>
                      <TableSortLabel active={active} direction={active ? state.sort!.dir : "asc"} onClick={() => onSort(c.key)}>
                        {c.label}
                      </TableSortLabel>
                    </TableCell>
                  );
                })}
              </TableRow>
            </TableHead>
            <TableBody>
              {result.rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={Math.max(1, result.columns.length)} sx={{ border: 0 }}>
                    <EmptyState
                      icon={<FileSearch size={24} />}
                      title={filtered ? "No rows match these filters" : "No data in this period"}
                      hint={filtered ? "Try another search or clear the filters." : "Pick another date range above."}
                    />
                  </TableCell>
                </TableRow>
              ) : (
                result.rows.map((r, i) => (
                  <TableRow key={i}>
                    {result.columns.map((c) => (
                      <TableCell
                        key={c.key}
                        align={align(c)}
                        sx={{
                          fontVariantNumeric: "tabular-nums",
                          // Period / month / year labels and product names stay on one line.
                          whiteSpace: c.kind === "text" && !PERIOD_KEYS.has(c.key) && !PRODUCT_KEYS.has(c.key) ? "normal" : "nowrap",
                          ...(PERIOD_KEYS.has(c.key) ? { minWidth: 150 } : {}),
                          ...(PRODUCT_KEYS.has(c.key) ? { minWidth: 280 } : {}),
                        }}
                      >
                        {show(c.kind, r[c.key] ?? null)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              )}
            </TableBody>
            {result.totals && result.rows.length > 0 ? (
              <TableFooter>
                <TableRow sx={{ bgcolor: ui.sunken }}>
                  {result.columns.map((c, i) => {
                    const v = result.totals![c.key] ?? null;
                    return (
                      <TableCell
                        key={c.key}
                        align={align(c)}
                        sx={{ fontWeight: 700, color: "text.primary", fontSize: 14, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}
                      >
                        {i === 0 && (v === null || v === "") ? "Total" : v === null ? "" : show(c.kind, v)}
                      </TableCell>
                    );
                  })}
                </TableRow>
              </TableFooter>
            ) : null}
          </Table>
        </Box>
        {state.pageSize !== "all" ? (
          <Pager
            total={result.total}
            page={state.page}
            pageSize={state.pageSize}
            onPage={(page) => go({ page, search: state.search })}
            onPageSize={(n) => go({ pageSize: n === ALL_PAGE_SIZE ? "all" : (n as ReportPageSize), search: state.search })}
          />
        ) : null}
        {result.totals && result.rows.length > 0 && (state.search || result.total > result.rows.length) ? (
          <Typography variant="caption" component="p" sx={{ color: "text.secondary", mt: 0.5 }}>
            {state.search
              ? `The total row covers the ${result.total.toLocaleString("en-US")} ${result.total === 1 ? "row" : "rows"} matching the search${result.total > result.rows.length ? ", not just this page" : ""}.`
              : `The total row covers all ${result.total.toLocaleString("en-US")} rows, not just this page.`}
          </Typography>
        ) : null}
        {(result.notes ?? []).map((n) => (
          <Typography key={n} variant="caption" component="p" sx={{ color: "text.secondary", mt: 1 }}>
            {n}
          </Typography>
        ))}
      </Box>
    </>
  );
}
