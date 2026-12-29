import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { loadAuthUser } from "@/lib/rbac/check";
import { refreshAuthToken, TOKEN_REFRESH_MS } from "@/lib/auth/token";
import type { Prisma } from "@/generated/prisma/client";

let cashierId: number;
let adminId: number;

beforeAll(async () => {
  cashierId = (await prisma.user.findUniqueOrThrow({ where: { username: "cashier" } })).id;
  adminId = (await prisma.user.findUniqueOrThrow({ where: { username: "admin" } })).id;
});

afterEach(async () => {
  await prisma.user.updateMany({
    where: { id: { in: [cashierId, adminId] } },
    data: { isActive: true, deletedAt: null },
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("loadAuthUser", () => {
  it("loads an active user with role permissions", async () => {
    const u = await loadAuthUser(cashierId, prisma);
    expect(u).not.toBeNull();
    expect(u!.username).toBe("cashier");
    expect(u!.role).toBe("CASHIER");
    expect(u!.permissions).toContain("pos.sell");
    expect(u!.permissions).not.toContain("orders.refund");
  });

  it("returns null after the user is deactivated (Review Focus 2)", async () => {
    await prisma.user.update({ where: { id: cashierId }, data: { isActive: false } });
    expect(await loadAuthUser(cashierId, prisma)).toBeNull();
  });

  it("returns null for a soft-deleted user", async () => {
    await prisma.user.update({ where: { id: cashierId }, data: { deletedAt: new Date() } });
    expect(await loadAuthUser(cashierId, prisma)).toBeNull();
  });

  it("returns null for an unknown id", async () => {
    expect(await loadAuthUser(999_999, prisma)).toBeNull();
  });
});

describe("refreshAuthToken (jwt callback, Review Focus 2)", () => {
  it("keeps a fresh token without touching the DB", async () => {
    const user = (await loadAuthUser(cashierId, prisma))!;
    const now = Date.now();
    await prisma.user.update({ where: { id: cashierId }, data: { isActive: false } });
    const token = { authUser: user, refreshedAt: now - 10_000 };
    expect(await refreshAuthToken(token, now, prisma)).toBe(token);
  });

  it("invalidates a stale token once the user is deactivated", async () => {
    const user = (await loadAuthUser(cashierId, prisma))!;
    const now = Date.now();
    await prisma.user.update({ where: { id: cashierId }, data: { isActive: false } });
    const token = { authUser: user, refreshedAt: now - TOKEN_REFRESH_MS - 1 };
    expect(await refreshAuthToken(token, now, prisma)).toBeNull();
  });

  it("refreshes permissions on a stale token", async () => {
    const user = (await loadAuthUser(cashierId, prisma))!;
    const now = Date.now();
    const token = { authUser: { ...user, permissions: [] }, refreshedAt: now - TOKEN_REFRESH_MS - 1 };
    const out = await refreshAuthToken(token, now, prisma);
    expect(out?.authUser?.permissions).toContain("pos.sell");
    expect(out?.refreshedAt).toBe(now);
  });

  it("invalidates a token without a user", async () => {
    expect(await refreshAuthToken({}, Date.now(), prisma)).toBeNull();
  });
});
