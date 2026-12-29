import { describe, expect, it } from "vitest";
import type { AuthUser } from "@/lib/auth/login";
import type { PermissionKey } from "@/lib/rbac/permissions";
import { DomainError } from "@/server/errors";
import {
  applyTableParams,
  getReport,
  listReports,
  MAX_EXPORT_ROWS,
  registerReport,
  visibleColumns,
  type ReportColumn,
  type ReportDefinition,
} from "@/server/reports/framework";

const user = (permissions: PermissionKey[]): AuthUser => ({
  id: 1,
  username: "u",
  name: "U",
  role: "X",
  branchId: 1,
  permissions,
});

const def = (slug: string, permission: PermissionKey): ReportDefinition => ({
  slug,
  title: slug,
  description: "",
  group: "Sales",
  permission,
  run: async () => ({ columns: [], rows: [], total: 0 }),
});

describe("registry", () => {
  registerReport(def("fw-sales", "reports.sales"));
  registerReport(def("fw-fin", "reports.financial"));

  it("lists only reports the user may run", () => {
    const slugs = (ps: PermissionKey[]) => listReports(user(ps)).map((d) => d.slug).filter((s) => s.startsWith("fw-"));
    expect(slugs(["reports.sales"])).toEqual(["fw-sales"]);
    expect(slugs(["reports.sales", "reports.financial"])).toEqual(["fw-sales", "fw-fin"]);
    expect(slugs([])).toEqual([]);
  });

  it("returns undefined for an unknown slug", () => {
    expect(getReport("fw-sales")?.slug).toBe("fw-sales");
    expect(getReport("nope")).toBeUndefined();
  });

  it("re-registering a slug replaces it", () => {
    registerReport({ ...def("fw-sales", "reports.sales"), title: "New" });
    expect(getReport("fw-sales")?.title).toBe("New");
  });
});

const cols: ReportColumn[] = [
  { key: "name", label: "Name", kind: "text" },
  { key: "amount", label: "Amount", kind: "money" },
  { key: "cost", label: "Cost", kind: "money", financial: true },
];

describe("visibleColumns", () => {
  it("drops financial columns without reports.financial", () => {
    expect(visibleColumns(cols, user(["reports.sales"])).map((c) => c.key)).toEqual(["name", "amount"]);
    expect(visibleColumns(cols, user(["reports.financial"])).map((c) => c.key)).toEqual(["name", "amount", "cost"]);
  });
});

describe("applyTableParams", () => {
  const rows = [
    { name: "Beef", amount: "100.00" },
    { name: "chicken", amount: "9.50" },
    { name: "Veg", amount: null },
    { name: "Cheese chicken", amount: "20.00" },
  ];

  it("searches text columns case-insensitively", () => {
    const r = applyTableParams(rows, cols, { search: " CHICKEN ", page: 1, pageSize: 25 });
    expect(r.total).toBe(2);
    expect(r.rows.map((x) => x.name)).toEqual(["chicken", "Cheese chicken"]);
  });

  it("sorts money numerically, empties last", () => {
    const asc = applyTableParams(rows, cols, { sort: { key: "amount", dir: "asc" }, page: 1, pageSize: 25 });
    expect(asc.rows.map((x) => x.name)).toEqual(["chicken", "Cheese chicken", "Beef", "Veg"]);
    const desc = applyTableParams(rows, cols, { sort: { key: "amount", dir: "desc" }, page: 1, pageSize: 25 });
    expect(desc.rows.map((x) => x.name)).toEqual(["Beef", "Cheese chicken", "chicken", "Veg"]);
  });

  it("ignores an unknown sort key", () => {
    const r = applyTableParams(rows, cols, { sort: { key: "bogus", dir: "asc" }, page: 1, pageSize: 25 });
    expect(r.rows).toEqual(rows);
  });

  it("pages 1-based and reports the unpaged total", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ name: `p${i}`, amount: "1.00" }));
    const p3 = applyTableParams(many, cols, { page: 3, pageSize: 25 });
    expect(p3.total).toBe(60);
    expect(p3.rows.map((x) => x.name)).toEqual(Array.from({ length: 10 }, (_, i) => `p${50 + i}`));
    expect(applyTableParams(many, cols, { page: 0, pageSize: 50 }).rows).toHaveLength(50);
  });

  it("returns all rows for pageSize all, refusing more than 50 000", () => {
    const ok = Array.from({ length: MAX_EXPORT_ROWS }, () => ({ name: "x", amount: "1.00" }));
    expect(applyTableParams(ok, cols, { page: 1, pageSize: "all" }).rows).toHaveLength(MAX_EXPORT_ROWS);
    const tooMany = [...ok, { name: "y", amount: "1.00" }];
    expect(() => applyTableParams(tooMany, cols, { page: 1, pageSize: "all" })).toThrow(DomainError);
    expect(() => applyTableParams(tooMany, cols, { page: 1, pageSize: "all" })).toThrow(/50,000/);
  });
});
