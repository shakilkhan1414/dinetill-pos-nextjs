import { describe, expect, it } from "vitest";
import { LOGIN_ERROR_MESSAGES, loginErrorFromParams, loginSchema } from "@/lib/auth/login-schema";
import { roleLabel } from "@/lib/rbac/role-label";

describe("login form helpers", () => {
  it("uses the exact brief copy", () => {
    expect(LOGIN_ERROR_MESSAGES.invalid).toBe("Invalid username or password");
    expect(LOGIN_ERROR_MESSAGES.locked).toBe("Too many attempts. Try again in 15 minutes.");
  });

  it("maps Auth.js callback params: only code=locked is the lockout message", () => {
    expect(loginErrorFromParams(null, null)).toBeNull();
    expect(loginErrorFromParams("CredentialsSignin", "credentials")).toBe("invalid");
    expect(loginErrorFromParams("CredentialsSignin", "locked")).toBe("locked");
    expect(loginErrorFromParams("Configuration", null)).toBe("invalid");
  });

  it("requires both fields and trims the username", () => {
    expect(loginSchema.safeParse({ username: "  ", password: "x" }).success).toBe(false);
    expect(loginSchema.safeParse({ username: "a", password: "" }).success).toBe(false);
    expect(loginSchema.parse({ username: " Admin ", password: "p" }).username).toBe("Admin");
  });

  it("formats role names for the top bar chip", () => {
    expect(roleLabel("SUPER_ADMIN")).toBe("Super Admin");
    expect(roleLabel("CASHIER")).toBe("Cashier");
  });
});
