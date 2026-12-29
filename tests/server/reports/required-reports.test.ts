import { describe, expect, it, vi } from "vitest";
import { reportExportUrl } from "@/components/reports/report-query";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import type { ReportResult } from "@/server/reports/framework";

const mocks = vi.hoisted(() => ({ getSessionUser: vi.fn() }));

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/db", () => ({ prisma: { shopSettings: { findUnique: async () => ({ weekStartDay: 6 }) } } }));
vi.mock("@/lib/rbac/guard", async () => {
  const check = await import("@/lib/rbac/check");
  return { ...check, getSessionUser: mocks.getSessionUser };
});

const { listReports } = await import("@/server/reports/framework");
await import("@/server/reports/registry");
const { GET } = await import("@/app/api/reports/[slug]/route");

/** The 14 reports the owner asked for (design §5.9), as slug → title. */
const REPORTS: [string, string][] = [
  ["daily-sales", "Daily sales"],
  ["weekly-sales", "Weekly sales"],
  ["monthly-sales", "Monthly sales"],
  ["yearly-sales", "Yearly sales"],
  ["product-sales", "Product sales"],
  ["category-sales", "Category sales"],
  ["item-pieces", "Item Sales Report"],
  ["payment-methods", "Payment methods"],
  ["employee-sales", "Employee sales"],
  ["refunds-cancellations", "Refunds & cancellations"],
  ["profit-loss", "Profit & loss"],
  ["expenses", "Expenses"],
  ["purchases", "Purchases"],
  ["cash-register", "Cash register"],
];

const ADMIN = { id: 1, username: "a", name: "A", role: "SUPER_ADMIN", branchId: 1, permissions: [...PERMISSIONS] };
const TYPES = {
  csv: "text/csv; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
} as const;

describe("the 14 required reports", () => {
  const defs = listReports(ADMIN as never);

  it("registry holds exactly these 14 slugs and titles", () => {
    const key = (a: [string, string], b: [string, string]) => a[0].localeCompare(b[0]);
    expect(defs.map((d): [string, string] => [d.slug, d.title]).sort(key)).toEqual([...REPORTS].sort(key));
    expect(new Set(defs.map((d) => d.slug)).size).toBe(14);
  });

  it.each(REPORTS)("%s exports to csv, xlsx and pdf", async (slug) => {
    const def = defs.find((d) => d.slug === slug)!;
    const result: ReportResult = {
      columns: [{ key: "name", label: "Name", kind: "text" }],
      rows: [{ name: "row" }],
      total: 1,
      totals: { name: null },
    };
    // Stub only the data query; the route, export builders and URL mapping are the real ones.
    const run = vi.spyOn(def, "run").mockResolvedValue(result);
    try {
      mocks.getSessionUser.mockResolvedValue(ADMIN);
      for (const format of ["csv", "xlsx", "pdf"] as const) {
        const url = reportExportUrl(slug, { from: "2025-03-10", to: "2025-03-11", search: "", sort: null, filters: {} } as never, format);
        expect(url).toMatch(new RegExp(`^/api/reports/(export/)?${slug}\\?`));
        const res = await GET(new Request(`http://localhost${url}`), { params: Promise.resolve({ slug }) });
        expect(res.status, `${slug} ${format}`).toBe(200);
        expect(res.headers.get("content-type")).toBe(TYPES[format]);
        expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(0);
      }
      expect(run).toHaveBeenCalledTimes(3);
    } finally {
      run.mockRestore();
    }
  });
});
