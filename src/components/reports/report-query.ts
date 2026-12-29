/** Pure, client-safe URL helpers for the generic report page (mirror of server/reports/params.ts). */

export type ReportPageSize = 25 | 50 | 100 | 5000 | "all";
export const REPORT_PAGE_SIZES: ReportPageSize[] = [25, 50, 100];
export const DEFAULT_PAGE_SIZE: ReportPageSize = 50;

export type ReportQuery = {
  preset: string;
  from?: string;
  to?: string;
  search?: string;
  sort?: { key: string; dir: "asc" | "desc" };
  page?: number;
  pageSize?: ReportPageSize;
  extra?: Record<string, string>;
  format?: string;
};

/** `?…` query for a report (inverse of parseReportParams); default values are omitted. */
export function reportQuery(q: ReportQuery): string {
  const qs = new URLSearchParams();
  qs.set("preset", q.preset);
  if (q.preset === "custom" && q.from && q.to) {
    qs.set("from", q.from);
    qs.set("to", q.to);
  }
  if (q.search) qs.set("q", q.search);
  if (q.sort) {
    qs.set("sort", q.sort.key);
    qs.set("dir", q.sort.dir);
  }
  if (q.page && q.page > 1) qs.set("page", String(q.page));
  if (q.pageSize && q.pageSize !== DEFAULT_PAGE_SIZE) qs.set("pageSize", String(q.pageSize));
  for (const [k, v] of Object.entries(q.extra ?? {})) if (v) qs.set(k, v);
  if (q.format) qs.set("format", q.format);
  return `?${qs.toString()}`;
}

/**
 * Export link for exactly what is on screen: the displayed inclusive Dhaka
 * dates as preset=custom (a click after midnight still exports the same days),
 * search, sort and filters; every row (the route ignores paging for files).
 */
export function reportExportUrl(slug: string, q: Omit<ReportQuery, "preset" | "page" | "pageSize" | "format"> & { from: string; to: string }, format: "csv" | "xlsx" | "pdf"): string {
  const base = STATIC_API_SLUGS.has(slug) ? "/api/reports/export/" : "/api/reports/";
  return `${base}${encodeURIComponent(slug)}${reportQuery({ ...q, preset: "custom", format })}`;
}

/** Static routes under /api/reports that shadow /api/reports/[slug] (e.g. the Expenses page CSV). */
const STATIC_API_SLUGS = new Set(["expenses", "item-sales", "employee-performance", "export"]);
