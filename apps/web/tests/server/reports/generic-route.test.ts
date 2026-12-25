import { beforeEach, describe, expect, it, vi } from "vitest";
import { reportExportUrl } from "@/components/reports/report-query";
import type { ReportParams, ReportResult } from "@/server/reports/framework";

const mocks = vi.hoisted(() => ({ getSessionUser: vi.fn(), run: vi.fn() }));

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/db", () => ({ prisma: { shopSettings: { findUnique: async () => ({ weekStartDay: 6 }) } } }));
vi.mock("@/lib/rbac/guard", async () => {
  const check = await import("@/lib/rbac/check");
  return { ...check, getSessionUser: mocks.getSessionUser };
});
vi.mock("@/server/reports/registry", async () => {
  const fw = await import("@/server/reports/framework");
  fw.registerReport({
    slug: "t-sales",
    title: "Test sales",
    description: "",
    group: "Sales",
    permission: "reports.sales",
    filters: [{ key: "kind", label: "Kind", options: [{ value: "a", label: "A" }] }],
    run: mocks.run,
  });
  return {};
});

const { GET } = await import("@/app/api/reports/[slug]/route");

const USER = { id: 1, username: "m", name: "M", role: "MANAGER", branchId: 7, permissions: ["reports.sales"] };
const RESULT: ReportResult = {
  columns: [{ key: "name", label: "Name", kind: "text" }],
  rows: [{ name: "=x" }],
  total: 1,
  totals: { name: null },
};
const get = (slug: string, qs = "") =>
  GET(new Request(`http://localhost/api/reports/${slug}${qs}`), { params: Promise.resolve({ slug }) });

beforeEach(() => {
  mocks.getSessionUser.mockReset().mockResolvedValue(USER);
  mocks.run.mockReset().mockResolvedValue(RESULT);
});

describe("GET /api/reports/[slug]", () => {
  it("401 signed out, 404 unknown slug, 403 without the report's permission", async () => {
    mocks.getSessionUser.mockResolvedValueOnce(null);
    expect((await get("t-sales")).status).toBe(401);
    expect((await get("nope")).status).toBe(404);
    mocks.getSessionUser.mockResolvedValueOnce({ ...USER, permissions: [] });
    expect((await get("t-sales")).status).toBe(403);
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it.each([
    "?format=doc",
    "?preset=tomorow",
    "?from=2025-03-01&to=2025-03-02",
    "?preset=custom&from=2024-01-01&to=2025-03-01",
    "?pageSize=10",
    "?page=0",
    "?dir=up&sort=name",
    "?kind=zzz",
  ])("400 for %s", async (qs) => {
    const res = await get("t-sales", qs);
    expect(res.status).toBe(400);
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("json passes paging, search, sort and filters through, no-store", async () => {
    const res = await get("t-sales", "?preset=custom&from=2025-03-10&to=2025-03-11&q=chick&sort=name&dir=desc&page=2&pageSize=25&kind=a");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const p = mocks.run.mock.calls[0][2] as ReportParams;
    expect(p).toMatchObject({ search: "chick", sort: { key: "name", dir: "desc" }, page: 2, pageSize: 25, extra: { kind: "a" } });
    expect(p.range).toEqual({ start: new Date("2025-03-09T18:00:00Z"), end: new Date("2025-03-11T18:00:00Z") });
    expect(await res.json()).toMatchObject({ slug: "t-sales", total: 1, rows: [{ name: "=x" }] });
  });

  it.each([
    ["csv", "text/csv; charset=utf-8"],
    ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    ["pdf", "application/pdf"],
  ])("%s exports every row with a download filename", async (format, type) => {
    const res = await get("t-sales", `?preset=custom&from=2025-03-10&to=2025-03-11&page=3&format=${format}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(type);
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename="momobucks-t-sales-20250310-20250311.${format}"`);
    expect((mocks.run.mock.calls[0][2] as ReportParams)).toMatchObject({ page: 1, pageSize: "all" });
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(0);
  });

  it("400 with a clear message when an export exceeds 50 000 rows", async () => {
    const { DomainError } = await import("@/server/errors");
    mocks.run.mockRejectedValueOnce(new DomainError("This report has 50,001 rows; exports are limited to 50,000."));
    const res = await get("t-sales", "?format=csv");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/50,000/);
  });

  it("PDF is capped at 5 000 rows (400 suggesting CSV / Excel); CSV / Excel keep 50 000", async () => {
    const big: ReportResult = { ...RESULT, rows: Array.from({ length: 5_001 }, (_, i) => ({ name: `r${i}` })), total: 5_001 };
    mocks.run.mockResolvedValue(big);
    const pdf = await get("t-sales", "?format=pdf");
    expect(pdf.status).toBe(400);
    expect((await pdf.json()).error).toMatch(/PDF exports are limited to 5,000.*CSV or Excel/);
    expect((await get("t-sales", "?format=csv")).status).toBe(200);
    mocks.run.mockResolvedValue({ ...big, rows: big.rows.slice(0, 5_000), total: 5_000 });
    expect((await get("t-sales", "?format=pdf")).status).toBe(200);
  });
});

describe("parseReportParams pageSize", () => {
  it("accepts all only on the export route; the page clamps it to 100", async () => {
    const { parseReportParams } = await import("@/server/reports/params");
    const { getReport } = await import("@/server/reports/framework");
    const def = getReport("t-sales")!;
    const at = (strict: boolean) => {
      const r = parseReportParams((k) => (k === "pageSize" ? "all" : undefined), def, 6, new Date(), strict);
      return r.ok ? r.value.params.pageSize : null;
    };
    expect(at(true)).toBe("all");
    expect(at(false)).toBe(5000);
  });
});

describe("reportExportUrl", () => {
  it("exports the displayed days as preset=custom with search/sort/filters, never paging", () => {
    expect(
      reportExportUrl("product-sales", { from: "2025-03-10", to: "2025-03-11", search: "momo", sort: { key: "pieces", dir: "desc" }, extra: { k: "v" } }, "csv"),
    ).toBe("/api/reports/product-sales?preset=custom&from=2025-03-10&to=2025-03-11&q=momo&sort=pieces&dir=desc&k=v&format=csv");
  });
  it("routes slugs shadowed by static /api/reports routes through /api/reports/export", () => {
    expect(reportExportUrl("expenses", { from: "2025-03-10", to: "2025-03-10" }, "pdf")).toBe(
      "/api/reports/export/expenses?preset=custom&from=2025-03-10&to=2025-03-10&format=pdf",
    );
  });
});
