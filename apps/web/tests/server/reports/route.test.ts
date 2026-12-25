import { beforeEach, describe, expect, it, vi } from "vitest";
import { ForbiddenError, UnauthorizedError } from "@/lib/rbac/check";
import { report } from "./report-fixture";

const mocks = vi.hoisted(() => ({
  requirePermission: vi.fn(),
  getMomoSalesReport: vi.fn(),
}));

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/db", () => ({
  prisma: { shopSettings: { findUnique: async () => ({ weekStartDay: 6 }) } },
}));
vi.mock("@/lib/rbac/guard", () => ({ requirePermission: mocks.requirePermission }));
vi.mock("@/server/reports/momo-sales", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/reports/momo-sales")>()),
  getMomoSalesReport: mocks.getMomoSalesReport,
}));

const { GET } = await import("@/app/api/reports/momo-sales/route");

const USER = { id: 1, branchId: 7 };
const get = (qs: string) => GET(new Request(`http://localhost/api/reports/momo-sales${qs}`));

beforeEach(() => {
  mocks.requirePermission.mockReset().mockResolvedValue(USER);
  mocks.getMomoSalesReport.mockReset().mockResolvedValue(report);
});

describe("GET /api/reports/momo-sales", () => {
  it("401 without a session, 403 without reports.sales", async () => {
    mocks.requirePermission.mockRejectedValueOnce(new UnauthorizedError());
    expect((await get("?format=csv")).status).toBe(401);
    mocks.requirePermission.mockRejectedValueOnce(new ForbiddenError());
    expect((await get("?format=csv")).status).toBe(403);
    expect(mocks.requirePermission).toHaveBeenCalledWith("reports.sales");
    expect(mocks.getMomoSalesReport).not.toHaveBeenCalled();
  });

  it.each([
    ["?format=doc", "unknown format"],
    ["?preset=tomorow", "preset typo"],
    ["?from=2025-03-01&to=2025-03-02", "from/to without preset=custom"],
    ["?preset=today&from=2025-03-01", "from with a non-custom preset"],
    ["?preset=custom&from=2025-03-02&to=2025-03-01", "from > to"],
    ["?preset=custom&from=2024-01-01&to=2025-03-01", "more than 366 days"],
    ["?preset=custom&from=2025-02-30&to=2025-03-01", "impossible date"],
  ])("400 for %s (%s)", async (qs) => {
    const res = await get(qs);
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty("error");
    expect(mocks.getMomoSalesReport).not.toHaveBeenCalled();
  });

  it("json by default, for the session user and the custom Dhaka range", async () => {
    const res = await get("?preset=custom&from=2025-03-10&to=2025-03-11");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const [, user, range] = mocks.getMomoSalesReport.mock.calls[0];
    expect(user).toBe(USER);
    expect(range).toEqual({ start: new Date("2025-03-09T18:00:00Z"), end: new Date("2025-03-11T18:00:00Z") });
  });

  it("no preset = today", async () => {
    expect((await get("")).status).toBe(200);
  });

  it.each([
    ["csv", "text/csv; charset=utf-8"],
    ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    ["pdf", "application/pdf"],
  ])("%s download headers", async (format, type) => {
    const res = await get(`?preset=this_month&format=${format}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(type);
    expect(res.headers.get("content-disposition")).toBe(
      `attachment; filename="momobucks-momo-sales-20250310-20250311.${format}"`,
    );
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(0);
  });
});
