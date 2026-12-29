import Decimal from "decimal.js";
import { roundMoney } from "@/lib/money";
import { applyTableParams, filterAndSort, pickColumns, type ReportColumn, type ReportParams, type ReportRow } from "./framework";

/*
 * Small shared helpers for the operations / finance report definitions.
 * Financial gating happens in the query layer: each report computes gated
 * cells only with reports.financial, and `pageRows` additionally keeps only
 * the visible columns' keys in every row (defence in depth).
 */

export type Row = ReportRow;

export const dec = (v: unknown): Decimal => (v === null || v === undefined ? new Decimal(0) : new Decimal(String(v)));
export const money = (v: Decimal.Value): string => roundMoney(v).toFixed(2);
/** Stock quantities: 3 dp as a number. */
export const qty = (v: Decimal.Value): number => Number(new Decimal(v).toFixed(3));
export const yesNo = (b: boolean): string => (b ? "Yes" : "No");

/**
 * Search + sort, then the page (framework rules, export cap included).
 * `filtered` holds every matching row object (extra keys kept) so totals and
 * notes follow the active search, like the sales reports; `rows` are
 * projected to the visible columns.
 */
export function filterRows<R extends Row>(
  rows: R[],
  columns: ReportColumn[],
  p: ReportParams,
): { filtered: R[]; rows: Row[]; total: number; searching: boolean } {
  const filtered = filterAndSort(rows, columns, p);
  const page = applyTableParams(filtered, columns, { page: p.page, pageSize: p.pageSize });
  return { filtered, rows: page.rows.map((r) => pickColumns(r, columns)), total: page.total, searching: Boolean(p.search?.trim()) };
}

export const sumMoneyOf = (rows: Row[], key: string): string => money(rows.reduce((s, r) => s.add(dec(r[key])), new Decimal(0)));

/** Search / sort / page (framework rules, export cap included), then project rows to the visible columns. */
export function pageRows(rows: Row[], columns: ReportColumn[], p: ReportParams): { rows: Row[]; total: number } {
  const out = applyTableParams(rows, columns, p);
  return { rows: out.rows.map((r) => pickColumns(r, columns)), total: out.total };
}
