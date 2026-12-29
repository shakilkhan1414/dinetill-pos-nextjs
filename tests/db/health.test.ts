import { describe, expect, it, vi } from "vitest";

// Real Prisma client against the test database (DATABASE_URL = DATABASE_URL_TEST in the db project).
vi.mock("next/server", () => ({ connection: async () => {} }));

const { GET } = await import("@/app/api/health/route");

describe("GET /api/health against the test database", () => {
  it("200 and db up", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, db: "up" });
  });
});
