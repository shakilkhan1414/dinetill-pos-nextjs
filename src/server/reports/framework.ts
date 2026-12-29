import type { PrismaClient } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import type { DateRange } from "@/lib/dates";
import { hasPermission } from "@/lib/rbac/check";
import type { PermissionKey } from "@/lib/rbac/permissions";
import { DomainError } from "@/server/errors";

/*
 * Report framework (pure server code: no Next imports).
 *
 * A ReportDefinition declares its columns and a server query; one generic page
 * (/admin/reports/[slug]) and one generic export route (/api/reports/[slug])
 * render and export any registered definition.
 *
 * Cell conventions: money = 2dp string, counts = number, dates = ISO string
 * (Dhaka formatting happens at render), percent = number (e.g. 12.5 = 12.5 %).
 * Financial columns (`financial: true`) must be omitted by `run` itself when
 * the user lacks `reports.financial` (see `visibleColumns` / `stripFinancial`).
 */

export type ColumnKind = "text" | "number" | "money" | "date" | "datetime" | "percent";

export type ReportColumn = {
  key: string;
  label: string;
  kind: ColumnKind;
  align?: "left" | "right";
  financial?: boolean;
  width?: number;
};

export type PageSize = 25 | 50 | 100 | 5000 | "all";

export type ReportParams = {
  range: DateRange;
  search?: string;
  sort?: { key: string; dir: "asc" | "desc" };
  page: number;
  pageSize: PageSize;
  extra?: Record<string, string>;
};

export type ReportCell = string | number | null;
export type ReportRow = Record<string, ReportCell>;

export type ReportResult = {
  columns: ReportColumn[];
  rows: ReportRow[];
  /** Row count after search, before paging. */
  total: number;
  totals?: ReportRow;
  notes?: string[];
};

export type ReportGroup = "Sales" | "Operations" | "Finance";

export type ReportFilter = { key: string; label: string; options?: { value: string; label: string }[] };

export type ReportDefinition = {
  slug: string;
  title: string;
  description: string;
  group: ReportGroup;
  permission: PermissionKey;
  filters?: ReportFilter[];
  run(db: PrismaClient, user: AuthUser, p: ReportParams): Promise<ReportResult>;
};

// ───────────────────────────── Registry ─────────────────────────────

const registry = new Map<string, ReportDefinition>();

/** Registers (or, on module re-evaluation, replaces) a definition by slug. */
export function registerReport(def: ReportDefinition): void {
  registry.set(def.slug, def);
}

/** Reports the user may run (definition permission), in registration order. */
export function listReports(user: AuthUser): ReportDefinition[] {
  return [...registry.values()].filter((d) => hasPermission(user, d.permission));
}

export function getReport(slug: string): ReportDefinition | undefined {
  return registry.get(slug);
}

// ───────────────────────────── Helpers ─────────────────────────────

export const PAGE_SIZES: readonly PageSize[] = [25, 50, 100, "all"];
/** Hard cap for `pageSize: "all"` (exports). */
export const MAX_EXPORT_ROWS = 50_000;

/** PDF exports draw every row: above this, ask for CSV / Excel instead. */
export const MAX_PDF_ROWS = 5_000;

export const tooManyPdfRowsMessage = (n: number) =>
  `This report has ${n.toLocaleString("en-US")} rows; PDF exports are limited to ${MAX_PDF_ROWS.toLocaleString("en-US")}. Download CSV or Excel instead, or narrow the date range or search.`;

export const tooManyRowsMessage = (n: number) =>
  `This report has ${n.toLocaleString("en-US")} rows; exports are limited to ${MAX_EXPORT_ROWS.toLocaleString("en-US")}. Narrow the date range or search.`;

/** Throws a DomainError when an unpaged ("all") request exceeds MAX_EXPORT_ROWS. */
export function assertExportSize(total: number, pageSize: PageSize): void {
  if (pageSize === "all" && total > MAX_EXPORT_ROWS) throw new DomainError(tooManyRowsMessage(total));
}

/** Columns the user may see (financial columns need `reports.financial`). */
export function visibleColumns(columns: ReportColumn[], user: AuthUser): ReportColumn[] {
  const financial = hasPermission(user, "reports.financial");
  return columns.filter((c) => financial || !c.financial);
}

/** Copy of `row` holding only the keys of `columns`. */
export function pickColumns(row: ReportRow, columns: ReportColumn[]): ReportRow {
  const out: ReportRow = {};
  for (const c of columns) out[c.key] = row[c.key] ?? null;
  return out;
}

const NUMERIC_KINDS: ReadonlySet<ColumnKind> = new Set(["number", "money", "percent"]);

/** Non-empty cells only (the caller puts empties last). */
function compareCells(a: string | number, b: string | number, kind: ColumnKind): number {
  if (NUMERIC_KINDS.has(kind)) return Number(a) - Number(b);
  return String(a).localeCompare(String(b));
}

/**
 * Search (case-insensitive substring over the text columns) and sort (by a
 * known column key, numeric for number/money/percent, stable, empty cells
 * last) without paging. Returns the given row objects (extra keys kept).
 */
export function filterAndSort<R extends ReportRow>(rows: R[], columns: ReportColumn[], p: Pick<ReportParams, "search" | "sort">): R[] {
  let out = rows;
  const q = p.search?.trim().toLowerCase();
  if (q) {
    const textKeys = columns.filter((c) => c.kind === "text").map((c) => c.key);
    out = out.filter((r) => textKeys.some((k) => String(r[k] ?? "").toLowerCase().includes(q)));
  }
  const col = p.sort ? columns.find((c) => c.key === p.sort!.key) : undefined;
  if (col && p.sort) {
    const dir = p.sort.dir === "desc" ? -1 : 1;
    out = out
      .map((r, i) => ({ r, i }))
      .sort((x, y) => {
        const a = x.r[col.key] ?? null;
        const b = y.r[col.key] ?? null;
        const emptyA = a === null || a === "";
        const emptyB = b === null || b === "";
        if (emptyA || emptyB) return emptyA === emptyB ? x.i - y.i : emptyA ? 1 : -1;
        return dir * compareCells(a!, b!, col.kind) || x.i - y.i;
      })
      .map((x) => x.r);
  }
  return out;
}

/**
 * In-memory search / sort / page over fully computed rows (report row counts
 * are small: days, products, categories, methods).
 * - search: case-insensitive substring over the text columns;
 * - sort: by a known column key (numeric for number/money/percent), stable,
 *   empty cells last; an unknown key keeps the given order;
 * - paging: 1-based `page`; `pageSize: "all"` returns every row but throws a
 *   DomainError beyond MAX_EXPORT_ROWS.
 */
export function applyTableParams(
  rows: ReportRow[],
  columns: ReportColumn[],
  p: Pick<ReportParams, "search" | "sort" | "page" | "pageSize">,
): { rows: ReportRow[]; total: number } {
  const out = filterAndSort(rows, columns, p);
  const total = out.length;
  if (p.pageSize === "all") {
    assertExportSize(total, "all");
    return { rows: out, total };
  }
  const page = Number.isInteger(p.page) && p.page > 0 ? p.page : 1;
  return { rows: out.slice((page - 1) * p.pageSize, page * p.pageSize), total };
}
