import { describe, expect, it, vi } from "vitest";

// A broken / missing DATABASE_URL makes importing the Prisma client throw.
// The health route must still answer (503, db down) and never echo the error.
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/db", () => {
  throw new Error("Invalid DATABASE_URL mysql://momobucks:S3cretPass@127.0.0.1:3306/momobucks"); // check-secrets: ignore-line (fake leak bait)
});

const { GET } = await import("@/app/api/health/route");

describe("GET /api/health with a broken database URL", () => {
  it("503 db down, no secrets", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await GET();
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ ok: false, db: "down" });
    expect(text).not.toMatch(/S3cretPass|DATABASE_URL|mysql:/);
  });
});
