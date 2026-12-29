import { describe, expect, it } from "vitest";
import type { AuthUser } from "@/lib/auth/login";
import { ROLE_PERMISSIONS } from "@/lib/rbac/permissions";
import { assertPermission, ForbiddenError, hasPermission, UnauthorizedError } from "@/lib/rbac/check";

const cashierUser: AuthUser = {
  id: 3,
  username: "cashier",
  name: "Cashier",
  role: "CASHIER",
  branchId: 1,
  permissions: ROLE_PERMISSIONS.CASHIER,
};

describe("hasPermission", () => {
  it("denies a cashier refunds", () => {
    expect(hasPermission(cashierUser, "orders.refund")).toBe(false);
  });
  it("allows a cashier to sell", () => {
    expect(hasPermission(cashierUser, "pos.sell")).toBe(true);
  });
});

describe("assertPermission", () => {
  it("throws UnauthorizedError (401) without a user", () => {
    const err = (() => {
      try {
        assertPermission(null, "pos.sell");
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(UnauthorizedError);
    expect((err as UnauthorizedError).status).toBe(401);
  });

  it("throws ForbiddenError (403) when the permission is missing", () => {
    expect(() => assertPermission(cashierUser, "orders.refund")).toThrow(ForbiddenError);
    try {
      assertPermission(cashierUser, "orders.refund");
    } catch (e) {
      expect((e as ForbiddenError).status).toBe(403);
    }
  });

  it("returns the user when permitted", () => {
    expect(assertPermission(cashierUser, "pos.sell")).toBe(cashierUser);
  });
});
