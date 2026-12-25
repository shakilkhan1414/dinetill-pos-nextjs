import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
}));

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/db", () => ({ prisma: { $queryRaw: mocks.queryRaw } }));

const { GET } = await import("@/app/api/health/route");
const { checkHealth } = await import("@/server/health");
const { APP_VERSION } = await import("@/lib/version");

const SECRET_ERROR = "Access denied for user 'momobucks'@'localhost' (using password: S3cretPass) mysql://momobucks:S3cretPass@db"; // check-secrets: ignore-line (fake leak bait)

beforeEach(() => {
  mocks.queryRaw.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/health", () => {
  it("200 with db up, the app version and an ISO time", async () => {
    mocks.queryRaw.mockResolvedValue([{ ok: 1 }]);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = await res.json();
    expect(body).toEqual({ ok: true, version: APP_VERSION, db: "up", time: expect.any(String) });
    expect(new Date(body.time).toISOString()).toBe(body.time);
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("503 with db down when the query fails, without leaking the error text", async () => {
    mocks.queryRaw.mockRejectedValue(new Error(SECRET_ERROR));
    const res = await GET();
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ ok: false, version: APP_VERSION, db: "down", time: expect.any(String) });
    expect(text).not.toMatch(/S3cretPass|Access denied|momobucks'@/);
  });

  it("only the documented keys are ever returned", async () => {
    mocks.queryRaw.mockRejectedValue("weird non-error value");
    const res = await GET();
    expect(Object.keys(await res.json()).sort()).toEqual(["db", "ok", "time", "version"]);
  });
});

describe("checkHealth", () => {
  it("reports down when the ping hangs longer than the timeout", async () => {
    const started = Date.now();
    const h = await checkHealth(() => new Promise(() => {}), 50);
    expect(h.db).toBe("down");
    expect(h.ok).toBe(false);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("reports down (never throws) when getting the client itself throws", async () => {
    const h = await checkHealth(() => {
      throw new Error(SECRET_ERROR);
    });
    expect(h).toMatchObject({ ok: false, db: "down" });
    expect(JSON.stringify(h)).not.toContain("S3cretPass");
  });
});
