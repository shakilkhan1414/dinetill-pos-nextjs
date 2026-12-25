import { describe, expect, it } from "vitest";
import { PASSWORD_MAX_BYTES, validatePassword } from "@/server/employees/passwords";
import { accountInput, employeeInput } from "@/server/employees/schemas";

describe("validatePassword", () => {
  it("accepts a password at the minimum length", () => {
    expect(validatePassword("abcdefgh", 8)).toBeNull();
  });

  it("rejects a password shorter than the configured minimum", () => {
    expect(validatePassword("abcdefg", 8)).toBe("Password must be at least 8 characters");
    expect(validatePassword("abcdefghij", 12)).toBe("Password must be at least 12 characters");
  });

  it("never allows fewer than 6 characters even if settings say less", () => {
    expect(validatePassword("abcde", 2)).toBe("Password must be at least 6 characters");
    expect(validatePassword("abcdef", 2)).toBeNull();
  });

  it("rejects blank passwords", () => {
    expect(validatePassword("          ", 8)).toBe("Password cannot be blank");
  });

  it("allows exactly 72 bytes and rejects 73 bytes (bcrypt truncation)", () => {
    expect(PASSWORD_MAX_BYTES).toBe(72);
    expect(validatePassword("a".repeat(72), 8)).toBeNull();
    expect(validatePassword("a".repeat(73), 8)).toBe("Password is too long (at most 72 bytes)");
  });

  it("counts UTF-8 bytes, not characters", () => {
    // "৳" is 3 bytes in UTF-8: 24 chars = 72 bytes ok, 25 chars = 75 bytes too long.
    expect(validatePassword("৳".repeat(24), 8)).toBeNull();
    expect(validatePassword("৳".repeat(25), 8)).toBe("Password is too long (at most 72 bytes)");
  });

  it("counts characters (code points) for the minimum", () => {
    expect(validatePassword("😀".repeat(8), 8)).toBeNull();
    expect(validatePassword("😀".repeat(7), 8)).toBe("Password must be at least 8 characters");
  });
});

describe("schemas", () => {
  it("normalises usernames and enforces the pattern", () => {
    expect(accountInput.parse({ username: "  Ali.Khan ", password: "x", roleId: 1 }).username).toBe("ali.khan");
    expect(accountInput.safeParse({ username: "ab", password: "x", roleId: 1 }).success).toBe(false);
    expect(accountInput.safeParse({ username: "a".repeat(33), password: "x", roleId: 1 }).success).toBe(false);
    expect(accountInput.safeParse({ username: "ali khan", password: "x", roleId: 1 }).success).toBe(false);
    expect(accountInput.safeParse({ username: "ali@x", password: "x", roleId: 1 }).success).toBe(false);
  });

  it("parses employee money/percent/date fields", () => {
    const e = employeeInput.parse({
      name: "  Ali   Khan ",
      phone: "",
      joinDate: "2026-01-05",
      salary: "15000",
      maxDiscountPercent: "7.5",
    });
    expect(e).toMatchObject({ name: "Ali Khan", phone: null, joinDate: "2026-01-05", salary: "15000.00", maxDiscountPercent: "7.50" });
    expect(employeeInput.safeParse({ name: "Ali", maxDiscountPercent: "101" }).success).toBe(false);
    expect(employeeInput.safeParse({ name: "Ali", maxDiscountPercent: "5", joinDate: "2026-13-01" }).success).toBe(false);
    expect(employeeInput.safeParse({ name: "Ali", maxDiscountPercent: "5", salary: "-1" }).success).toBe(false);
  });
});
