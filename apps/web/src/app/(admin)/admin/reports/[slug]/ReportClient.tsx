"use client";

import { ALL_PAGE_SIZE, PAGE_SIZE_OPTIONS } from "@/lib/page-size";
import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import InputAdornment from "@mui/material/InputAdornment";
import LinearProgress from "@mui/material/LinearProgress";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableFooter from "@mui/material/TableFooter";
import TableHead from "@mui/material/TableHead";
import TablePagination from "@mui/material/TablePagination";
import TableRow from "@mui/material/TableRow";
import TableSortLabel from "@mui/material/TableSortLabel";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { ChevronLeft, Download, FileSearch, Search } from "lucide-react";
import PageHeader from "@/components/admin/PageHeader";
import DateRangeFilter from "@/components/dashboard/DateRangeFilter";
import type { DashboardPreset } from "@/components/dashboard/range";
import { reportExportUrl, reportQuery, type ReportPageSize } from "@/components/reports/report-query";
import { formatBDT } from "@/lib/money";
import { DHAKA_TZ } from "@/lib/dates";
import type { ColumnKind, ReportCell, ReportColumn, ReportFilter, ReportGroup, ReportResult } from "@/server/reports/framework";
import { brand } from "@/theme/theme";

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

const SEARCH_MAX = 100;
const PERIOD_KEYS = new Set(["period", "month", "year"]);
const PRODUCT_KEYS = new Set(["product"]);
const visuallyHidden = { position: "absolute", width: 1, height: 1, p: 0, m: -1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0 } as const;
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
    Array.from(new URLSearchParams(query({ preset: "today" }).slice(1)).entries()).filter(
      ([k]) => k !== "preset" && k !== "from" && k !== "to",
    ),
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

  const headerSx = {
    bgcolor: brand.creamDeep,
    color: "text.secondary",
    fontWeight: 700,
    fontSize: 12,
    letterSpacing: "0.08em",
    textTransform: "uppercase",
    whiteSpace: "nowrap",
  } as const;

  return (
    <Box sx={{ maxWidth: 1360 }}>
      <Button component={Link} href="/admin/reports" size="small" startIcon={<ChevronLeft size={16} />} sx={{ mb: 1, ml: -1 }}>
        All reports
      </Button>
      <PageHeader
        overline={`Reports · ${report.group}`}
        title={report.title}
        description={report.description}
        actions={[exportBtn("xlsx", "Excel"), exportBtn("csv", "CSV"), exportBtn("pdf", "PDF")]}
      />

      <Box sx={{ mb: 2 }}>
        <DateRangeFilter key={`${state.preset}:${state.from}:${state.to}`} preset={state.preset} from={state.from} to={state.to} label={state.label} keep={keep} />
      </Box>

      {searchable || report.filters.length ? (
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.5, mb: 2, position: "relative" }}>
          {searchable ? (
            <TextField
              size="small"
              placeholder="Search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              sx={{ flex: "1 1 240px", maxWidth: 360, bgcolor: "background.paper" }}
              slotProps={{
                htmlInput: { "aria-label": `Search ${report.title}`, maxLength: SEARCH_MAX },
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <Search size={16} />
                    </InputAdornment>
                  ),
                },
              }}
            />
          ) : null}
          {report.filters.map((f) => {
            if (!f.options) return null;
            // Definitions with an "All" choice list it as { value: "" }; others (P&L group by) default to their first option.
            const hasAll = f.options.some((o) => o.value === "");
            return (
              <TextField
                key={f.key}
                select
                size="small"
                label={f.label}
                value={state.extra[f.key] ?? (hasAll ? "" : (f.options[0]?.value ?? ""))}
                onChange={(e) => {
                  const extra = { ...state.extra };
                  if (e.target.value) extra[f.key] = e.target.value;
                  else delete extra[f.key];
                  go({ extra, search: state.search });
                }}
                sx={{ minWidth: 170, bgcolor: "background.paper" }}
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
          {navigating ? (
            <LinearProgress aria-label="Loading report" role="progressbar" sx={{ position: "absolute", left: 0, right: 0, bottom: -8, height: 2, borderRadius: 1 }} />
          ) : null}
        </Box>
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
        <Box role="status" aria-live="polite" sx={visuallyHidden}>
          {navigating ? "Loading report" : `${result.total.toLocaleString("en-US")} ${result.total === 1 ? "row" : "rows"}`}
        </Box>
        <TableContainer
          component={Paper}
          variant="outlined"
          // Wide reports (daily/weekly/monthly sales…) scroll sideways inside this box so the last columns stay reachable.
          sx={{ borderRadius: "14px", overflowX: "auto" }}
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
                  <TableCell colSpan={Math.max(1, result.columns.length)} sx={{ py: 6, textAlign: "center", border: 0 }}>
                    <Box sx={{ display: "grid", justifyItems: "center", gap: 1 }}>
                      <FileSearch size={40} color={brand.muted} aria-hidden />
                      <Typography sx={{ fontWeight: 700 }}>{filtered ? "No rows match these filters" : "No data in this period"}</Typography>
                      <Typography variant="body2" sx={{ color: "text.secondary" }}>
                        {filtered ? "Try another search or clear the filters." : "Pick another date range above."}
                      </Typography>
                    </Box>
                  </TableCell>
                </TableRow>
              ) : (
                result.rows.map((r, i) => (
                  <TableRow key={i} hover>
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
                <TableRow sx={{ bgcolor: brand.creamDeep }}>
                  {result.columns.map((c, i) => {
                    const v = result.totals![c.key] ?? null;
                    return (
                      <TableCell
                        key={c.key}
                        align={align(c)}
                        sx={{ fontWeight: 800, color: "text.primary", fontSize: 14, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}
                      >
                        {i === 0 && (v === null || v === "") ? "Total" : v === null ? "" : show(c.kind, v)}
                      </TableCell>
                    );
                  })}
                </TableRow>
              </TableFooter>
            ) : null}
          </Table>
        </TableContainer>
        {result.total > 0 && state.pageSize !== "all" ? (
          <TablePagination
            component="div"
            count={result.total}
            page={Math.min(state.page - 1, Math.max(0, Math.ceil(result.total / state.pageSize) - 1))}
            rowsPerPage={state.pageSize}
            rowsPerPageOptions={PAGE_SIZE_OPTIONS}
            onPageChange={(_, p) => go({ page: p + 1, search: state.search })}
            onRowsPerPageChange={(e) => go({ pageSize: Number(e.target.value) === ALL_PAGE_SIZE ? "all" : (Number(e.target.value) as ReportPageSize), search: state.search })}
            labelRowsPerPage="Per page"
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
          <Typography key={n} variant="caption" component="p" sx={{ color: "text.secondary", fontStyle: "italic", mt: 1 }}>
            {n}
          </Typography>
        ))}
      </Box>
    </Box>
  );
}
