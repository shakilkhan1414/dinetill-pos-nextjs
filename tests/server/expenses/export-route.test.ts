import { beforeEach, describe, expect, it, vi } from "vitest";
import { ForbiddenError, UnauthorizedError } from "@/lib/rbac/check";

const mocks = vi.hoisted(() => ({ requirePermission: vi.fn(), exportExpensesCsv: vi.fn() }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/rbac/guard", () => ({ requirePermission: mocks.requirePermission }));
vi.mock("@/server/expenses/expenses", () => ({ exportExpensesCsv: mocks.exportExpensesCsv }));

const { GET } = await import("@/app/api/reports/expenses/route");
const get = (qs: string) => GET(new Request(`http://localhost/api/reports/expenses${qs}`));
const USER = { id: 1, branchId: 3 };

beforeEach(() => {
  mocks.requirePermission.mockReset().mockResolvedValue(USER);
  mocks.exportExpensesCsv.mockReset().mockResolvedValue({ csv: "\uFEFFDate\r\n", truncated: false });
});

describe("GET /api/reports/expenses", () => {
  it("401 / 403 without expenses.manage", async () => {
    mocks.requirePermission.mockRejectedValueOnce(new UnauthorizedError());
    expect((await get("?format=csv")).status).toBe(401);
    mocks.requirePermission.mockRejectedValueOnce(new ForbiddenError());
    expect((await get("?format=csv")).status).toBe(403);
    expect(mocks.requirePermission).toHaveBeenCalledWith("expenses.manage");
    expect(mocks.exportExpensesCsv).not.toHaveBeenCalled();
  });
  it("exports the current filters as a CSV attachment", async () => {
    const res = await get("?format=csv&q=gas&category=4&method=CASH&from=2032-01-01&to=2032-01-31&page=3");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="expenses-2032-01-01_2032-01-31.csv"');
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(mocks.exportExpensesCsv).toHaveBeenCalledWith({}, USER, expect.objectContaining({ search: "gas", categoryId: 4, method: "CASH", from: "2032-01-01", to: "2032-01-31" }));
  });
  it("400 for another format", async () => {
    expect((await get("?format=pdf")).status).toBe(400);
  });
});
