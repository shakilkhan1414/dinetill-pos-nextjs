import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { ROLE_PERMISSIONS } from "@/lib/rbac/permissions";
import { authorizeCredentials } from "@/lib/auth/login";
import { hashPassword, normalizeUsername, verifyPassword } from "@/lib/auth/password";

const IP = "127.0.0.1";
const login = (username: string, password: string, now?: Date) =>
  authorizeCredentials({ username, password, ip: IP }, now, prisma);

let tmpId: number;
const TMP = "tmp_login_user";
const PW = "Tmp@12345";

async function reset(username: string) {
  await prisma.loginAttempt.deleteMany({ where: { username } });
  await prisma.user.updateMany({
    where: { username },
    data: { failedLoginCount: 0, lockedUntil: null, isActive: true, deletedAt: null },
  });
}

beforeAll(async () => {
  const cashier = await prisma.user.findUniqueOrThrow({ where: { username: "cashier" } });
  const u = await prisma.user.upsert({
    where: { username: TMP },
    update: {},
    create: {
      username: TMP,
      passwordHash: await hashPassword(PW),
      name: "Tmp",
      roleId: cashier.roleId,
      branchId: cashier.branchId,
    },
  });
  tmpId = u.id;
});

afterEach(async () => {
  await reset(TMP);
  await reset("admin");
  await reset("cashier");
  await reset("nosuchuser");
});

afterAll(async () => {
  await prisma.loginAttempt.deleteMany({ where: { username: TMP } });
  await prisma.user.deleteMany({ where: { id: tmpId } });
  await prisma.$disconnect();
});

describe("password helpers", () => {
  it("hashes and verifies; normalizes usernames", async () => {
    const h = await hashPassword("abc");
    expect(h).toMatch(/^\$2[aby]\$12\$/);
    expect(await verifyPassword("abc", h)).toBe(true);
    expect(await verifyPassword("abd", h)).toBe(false);
    expect(normalizeUsername("  Admin ")).toBe("admin");
  });
});

describe("authorizeCredentials", () => {
  it("accepts admin with all permissions and writes audit", async () => {
    const r = await login("admin", "Admin@12345");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.user.username).toBe("admin");
      expect(r.user.role).toBe("SUPER_ADMIN");
      expect(r.user.permissions.length).toBe(ROLE_PERMISSIONS.SUPER_ADMIN.length);
    }
    const u = await prisma.user.findUniqueOrThrow({ where: { username: "admin" } });
    expect(u.lastLoginAt).not.toBeNull();
  });

  it("treats ' Admin ' as admin", async () => {
    expect((await login(" Admin ", "Admin@12345")).ok).toBe(true);
  });

  it("wrong password -> INVALID_CREDENTIALS and counter 1", async () => {
    const r = await login(TMP, "nope");
    expect(r).toEqual({ ok: false, error: "INVALID_CREDENTIALS" });
    const u = await prisma.user.findUniqueOrThrow({ where: { id: tmpId } });
    expect(u.failedLoginCount).toBe(1);
  });

  it("locks after 5 failures, even with correct password", async () => {
    const t0 = new Date("2026-12-10T10:00:00Z");
    for (let i = 0; i < 5; i++) {
      expect(await login(TMP, "bad", new Date(t0.getTime() + i * 1000))).toEqual({
        ok: false,
        error: "INVALID_CREDENTIALS",
      });
    }
    const t5 = new Date(t0.getTime() + 5000);
    expect(await login(TMP, PW, t5)).toEqual({ ok: false, error: "LOCKED" });
    const u = await prisma.user.findUniqueOrThrow({ where: { id: tmpId } });
    expect(u.lockedUntil).not.toBeNull();

    const later = new Date(u.lockedUntil!.getTime() + 60_000);
    const ok = await login(TMP, PW, later);
    expect(ok.ok).toBe(true);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: tmpId } });
    expect(after.failedLoginCount).toBe(0);
    expect(after.lockedUntil).toBeNull();
  });

  it("unknown username returns LOCKED after 5 failures", async () => {
    const t0 = new Date("2026-12-10T10:00:00Z");
    for (let i = 0; i < 5; i++) await login("nosuchuser", "bad", new Date(t0.getTime() + i * 1000));
    expect(await login("nosuchuser", "bad", new Date(t0.getTime() + 6000))).toEqual({ ok: false, error: "LOCKED" });
  });

  it("returns LOCKED with a wrong password, without extending the window", async () => {
    const t0 = new Date("2026-12-10T10:00:00Z");
    for (let i = 0; i < 5; i++) await login(TMP, "bad", new Date(t0.getTime() + i * 1000));
    expect(await login(TMP, "wrong", new Date(t0.getTime() + 6000))).toEqual({ ok: false, error: "LOCKED" });
    // locked rejections are not recorded
    expect(await prisma.loginAttempt.count({ where: { username: TMP } })).toBe(5);
  });

  it("a later failure does not clear the lock", async () => {
    const t0 = new Date("2026-12-10T10:00:00Z");
    for (let i = 0; i < 5; i++) await login(TMP, "bad", new Date(t0.getTime() + i * 1000));
    const before = await prisma.user.findUniqueOrThrow({ where: { id: tmpId } });
    expect(before.lockedUntil).not.toBeNull();
    await login(TMP, "bad", new Date(t0.getTime() + 7000));
    const after = await prisma.user.findUniqueOrThrow({ where: { id: tmpId } });
    expect(after.lockedUntil?.getTime()).toBe(before.lockedUntil!.getTime());
  });

  it("failures older than 15 minutes do not count toward lockout", async () => {
    const t0 = new Date("2026-12-10T10:00:00Z");
    for (let i = 0; i < 4; i++) await login(TMP, "bad", new Date(t0.getTime() + i * 1000));
    const r = await login(TMP, "bad", new Date(t0.getTime() + 16 * 60_000));
    expect(r).toEqual({ ok: false, error: "INVALID_CREDENTIALS" });
    expect(await login(TMP, PW, new Date(t0.getTime() + 16 * 60_000 + 1000))).toMatchObject({ ok: true });
  });

  it("inactive and soft-deleted users -> INVALID_CREDENTIALS", async () => {
    await prisma.user.update({ where: { id: tmpId }, data: { isActive: false } });
    expect(await login(TMP, PW)).toEqual({ ok: false, error: "INVALID_CREDENTIALS" });
    await prisma.user.update({ where: { id: tmpId }, data: { isActive: true, deletedAt: new Date() } });
    expect(await login(TMP, PW)).toEqual({ ok: false, error: "INVALID_CREDENTIALS" });
  });

  it("unknown user -> INVALID_CREDENTIALS and attempt recorded", async () => {
    expect(await login("nosuchuser", "x")).toEqual({ ok: false, error: "INVALID_CREDENTIALS" });
    expect(await prisma.loginAttempt.count({ where: { username: "nosuchuser", success: false } })).toBe(1);
  });

  it("rejects malformed input without throwing", async () => {
    expect(await login("", "")).toEqual({ ok: false, error: "INVALID_CREDENTIALS" });
  });
});
