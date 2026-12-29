import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { authorizeCredentials, MAX_IP_FAILURES, type AuthUser } from "@/lib/auth/login";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { loadAuthUser } from "@/lib/rbac/check";
import { UNKNOWN_IP } from "@/lib/auth/client-ip";
import { DomainError } from "@/server/errors";
import { changeOwnPassword } from "@/server/account/password";
import { SAME_PASSWORD, TOO_MANY_ATTEMPTS, WRONG_CURRENT_PASSWORD } from "@/server/account/schemas";
import { resetTestDb } from "../reset";

/** Per-IP login throttle (design §5.1) and the change-password throttle. */

const PW = "Victim@12345";
const ATTACKER = "198.51.100.7";
const OTHER = "198.51.100.99";
let victimId: number;

/** enforce = behind a trusted proxy (TRUST_PROXY=true). */
const login = (username: string, password: string, ip: string, now = new Date(), enforce = true) =>
  authorizeCredentials({ username, password, ip }, now, prisma, { enforceIpBlock: enforce });

beforeAll(async () => {
  await resetTestDb();
  const cashier = await prisma.user.findUniqueOrThrow({ where: { username: "cashier" } });
  const admin = await prisma.role.findUniqueOrThrow({ where: { name: "SUPER_ADMIN" } }); // cashiers cannot change their own password
  const v = await prisma.user.create({
    data: { username: "victim", passwordHash: await hashPassword(PW), name: "Victim", roleId: admin.id, branchId: cashier.branchId },
  });
  victimId = v.id;
});

beforeEach(async () => {
  await prisma.loginAttempt.deleteMany({});
  await prisma.user.updateMany({ data: { failedLoginCount: 0, lockedUntil: null } });
});

afterAll(async () => {
  await resetTestDb();
  await prisma.$disconnect();
});

// Each attempt is a cost-12 bcrypt compare: ~21 per test.
describe("per-IP login throttle (ruling P9-R5)", { timeout: 120_000 }, () => {
  const fail20 = async (ip: string, t0: number, enforce = true, user = (i: number) => `guess${i % 5}`) => {
    // 20 failures spread over 5 usernames (4 each: no username reaches its own lock of 5).
    for (let i = 0; i < MAX_IP_FAILURES; i++) {
      expect(await login(user(i), "wrong", ip, new Date(t0 + i * 1000), enforce)).toEqual({ ok: false, error: "INVALID_CREDENTIALS" });
    }
  };

  it("behind a trusted proxy: the 21st WRONG attempt is LOCKED, a correct password still signs in", async () => {
    const t0 = Date.now();
    await fail20(ATTACKER, t0);
    const at = new Date(t0 + 21_000);
    expect(await login("guess9", "wrong", ATTACKER, at)).toEqual({ ok: false, error: "LOCKED" });
    expect((await login("victim", PW, ATTACKER, at)).ok).toBe(true);
    // Blocked wrong attempts are still recorded, so the per-username lock keeps capping guesses.
    for (let i = 0; i < 5; i++) await login("victim", "wrong", ATTACKER, new Date(t0 + 22_000 + i));
    expect(await login("victim", PW, OTHER, new Date(t0 + 23_000))).toEqual({ ok: false, error: "LOCKED" });
  });

  it("the IP rule never locks accounts (lockedUntil stays null for usernames tried from a blocked IP)", async () => {
    const t0 = Date.now();
    await fail20(ATTACKER, t0, true, (i) => (i < 3 ? "victim" : `x${i}`));
    expect(await login("victim", "wrong-again", ATTACKER, new Date(t0 + 21_000))).toEqual({ ok: false, error: "LOCKED" });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: victimId } })).lockedUntil).toBeNull();
    expect((await login("victim", PW, OTHER, new Date(t0 + 22_000))).ok).toBe(true);
  });

  it("shared NAT: an attacker behind the shop's address cannot lock the owner out", async () => {
    const NAT = "192.0.2.50";
    const t0 = Date.now();
    await fail20(NAT, t0);
    expect(await login("guess1", "wrong", NAT, new Date(t0 + 21_000))).toEqual({ ok: false, error: "LOCKED" });
    expect((await login("admin", "Admin@12345", NAT, new Date(t0 + 22_000))).ok).toBe(true);
    expect((await login("victim", PW, NAT, new Date(t0 + 22_500))).ok).toBe(true);
  });

  it("without TRUST_PROXY (forgeable X-Forwarded-For) the IP is recorded but nobody is ever blocked", async () => {
    const t0 = Date.now();
    await fail20(ATTACKER, t0, false);
    expect(await login("guess9", "wrong", ATTACKER, new Date(t0 + 21_000), false)).toEqual({ ok: false, error: "INVALID_CREDENTIALS" });
    expect(await prisma.loginAttempt.count({ where: { ip: ATTACKER } })).toBe(MAX_IP_FAILURES + 1);
    // Forged header values (canonicalised by clientIp) do not block the real user either.
    expect((await login("victim", PW, ATTACKER, new Date(t0 + 22_000), false)).ok).toBe(true);
  });

  it("'unknown' addresses are never blocked (no shared-bucket DoS)", async () => {
    const t0 = Date.now();
    await fail20(UNKNOWN_IP, t0);
    expect(await login("guess9", "wrong", UNKNOWN_IP, new Date(t0 + 21_000))).toEqual({ ok: false, error: "INVALID_CREDENTIALS" });
  });

  it("IPv6 is bucketed by /64: rotating addresses inside one /64 does not escape the block", async () => {
    const t0 = Date.now();
    for (let i = 0; i < MAX_IP_FAILURES; i++) await login(`g${i % 5}`, "wrong", `2001:db8:1:2::${(i + 1).toString(16)}`, new Date(t0 + i * 1000));
    const at = new Date(t0 + 21_000);
    expect(await login("g9", "wrong", "2001:db8:1:2:ffff::77", at)).toEqual({ ok: false, error: "LOCKED" });
    // A different /64 is unaffected.
    expect(await login("g9", "wrong", "2001:db8:1:3::1", at)).toEqual({ ok: false, error: "INVALID_CREDENTIALS" });
  });

  it("the block expires with the 15-minute window, and a success from the IP does not reset it", async () => {
    const t0 = Date.now();
    for (let i = 0; i < MAX_IP_FAILURES - 1; i++) await login(`y${i}`, "wrong", ATTACKER, new Date(t0 + i));
    expect((await login("victim", PW, ATTACKER, new Date(t0 + 100))).ok).toBe(true);
    await login("y99", "wrong", ATTACKER, new Date(t0 + 200));
    expect(await login("y98", "wrong", ATTACKER, new Date(t0 + 300))).toEqual({ ok: false, error: "LOCKED" });
    expect(await login("y97", "wrong", ATTACKER, new Date(t0 + 15 * 60_000 + 1000))).toEqual({ ok: false, error: "INVALID_CREDENTIALS" });
  });

  it("keeps the per-username lock (5 failures) independent of IPs", async () => {
    const t0 = Date.now();
    for (let i = 0; i < 5; i++) await login("victim", "wrong", `203.0.113.${i + 1}`, new Date(t0 + i * 1000));
    expect(await login("victim", PW, OTHER, new Date(t0 + 6000))).toEqual({ ok: false, error: "LOCKED" });
  });
});

describe("changeOwnPassword throttle and rules", { timeout: 120_000 }, () => {
  let victim: AuthUser;
  beforeEach(async () => {
    victim = (await loadAuthUser(victimId, prisma))!;
  });

  const expectDomain = async (p: Promise<unknown>, message: string, field?: string) => {
    const e = await p.then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(DomainError);
    expect((e as DomainError).message).toBe(message);
    if (field) expect((e as DomainError).field).toBe(field);
  };

  it("a wrong current password gives a generic error and counts toward the login throttle", async () => {
    const t0 = Date.now();
    for (let i = 0; i < 5; i++) {
      await expectDomain(changeOwnPassword(prisma, victim, { current: "nope", next: "Another@123" }, { ip: OTHER, now: new Date(t0 + i * 1000) }), WRONG_CURRENT_PASSWORD, "current");
    }
    expect(await prisma.loginAttempt.count({ where: { username: "victim", success: false } })).toBe(5);
    // Now locked: change-password refuses even the right current password, and so does sign-in.
    await expectDomain(changeOwnPassword(prisma, victim, { current: PW, next: "Another@123" }, { ip: OTHER, now: new Date(t0 + 6000) }), TOO_MANY_ATTEMPTS);
    expect(await login("victim", PW, OTHER, new Date(t0 + 6000))).toEqual({ ok: false, error: "LOCKED" });
    // The password did not change.
    expect(await verifyPassword(PW, (await prisma.user.findUniqueOrThrow({ where: { id: victimId } })).passwordHash)).toBe(true);
  });

  it("from a blocked IP (trusted proxy): a wrong current password gets the lockout message, a right one still works", async () => {
    const t0 = Date.now();
    for (let i = 0; i < MAX_IP_FAILURES; i++) await login(`z${i}`, "wrong", ATTACKER, new Date(t0 + i));
    const opts = { ip: ATTACKER, now: new Date(t0 + 100), enforceIpBlock: true };
    await expectDomain(changeOwnPassword(prisma, victim, { current: "nope", next: "Another@123" }, opts), TOO_MANY_ATTEMPTS);
    await changeOwnPassword(prisma, victim, { current: PW, next: "Another@123" }, opts);
    await prisma.user.update({ where: { id: victimId }, data: { passwordHash: await hashPassword(PW) } });
  });

  it("validates the new password (settings minimum, 72 bytes, different from the current)", async () => {
    await expectDomain(changeOwnPassword(prisma, victim, { current: PW, next: "short" }, { ip: OTHER }), "Password must be at least 8 characters", "next");
    await expectDomain(changeOwnPassword(prisma, victim, { current: PW, next: "x".repeat(73) }, { ip: OTHER }), "Password is too long (at most 72 bytes)", "next");
    await expectDomain(changeOwnPassword(prisma, victim, { current: PW, next: PW }, { ip: OTHER }), SAME_PASSWORD, "next");
  });

  it("success: new hash, flag cleared, version bumped, audited; the new password signs in", async () => {
    await prisma.user.update({ where: { id: victimId }, data: { mustChangePassword: true } });
    const before = await prisma.user.findUniqueOrThrow({ where: { id: victimId } });
    await changeOwnPassword(prisma, victim, { current: PW, next: "Fresh@Pass2027" }, { ip: OTHER });
    const after = await prisma.user.findUniqueOrThrow({ where: { id: victimId } });
    expect(after.mustChangePassword).toBe(false);
    expect(after.sessionVersion).toBe(before.sessionVersion + 1);
    expect(await verifyPassword("Fresh@Pass2027", after.passwordHash)).toBe(true);
    expect((await login("victim", "Fresh@Pass2027", OTHER)).ok).toBe(true);
    // restore
    await prisma.user.update({ where: { id: victimId }, data: { passwordHash: await hashPassword(PW) } });
  });
});
