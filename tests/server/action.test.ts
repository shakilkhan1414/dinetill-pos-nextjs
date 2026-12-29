import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("@/lib/rbac/guard", async () => {
  const check = await vi.importActual<typeof import("@/lib/rbac/check")>("@/lib/rbac/check");
  return { ...check, requirePermission: vi.fn(), requireAnyPermission: vi.fn() };
});

import { Prisma } from "@/generated/prisma/client";
import { assertAnyPermission, ForbiddenError, UnauthorizedError } from "@/lib/rbac/check";
import { DomainError, runAction, toActionError } from "@/server/action";
import { toHttpError } from "@/server/http";
import type { AuthUser } from "@/lib/auth/login";

const user = { id: 1, username: "a", name: "A", role: "Super Admin", branchId: 1, permissions: [] } as unknown as AuthUser;
const schema = z.object({ name: z.string().min(1, "Required") });
const p2002 = (target: unknown) =>
  new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "x", meta: { target } });

describe("toActionError", () => {
  it("maps ZodError to fieldErrors", () => {
    const r = schema.safeParse({ name: "" });
    expect(r.success).toBe(false);
    if (!r.success) {
      const e = toActionError(r.error);
      expect(e.ok).toBe(false);
      expect(e.fieldErrors?.name).toBe("Required");
    }
  });
  it("maps P2002 (array target) to Already exists", () => {
    expect(toActionError(p2002(["name"])).fieldErrors?.name).toBe("Already exists");
  });
  it("maps P2002 (index string target)", () => {
    expect(toActionError(p2002("Category_name_key")).fieldErrors?.name).toBe("Already exists");
  });
  it("maps the MariaDB adapter meta shape (index name)", () => {
    const e = p2002(undefined);
    e.meta = { modelName: "Category", driverAdapterError: { cause: { kind: "UniqueConstraintViolation", constraint: { index: "Category_name_key" } } } };
    expect(toActionError(e).fieldErrors?.name).toBe("Already exists");
  });
  it("maps adapter constraint.fields and composite index to last field", () => {
    const a = p2002(undefined);
    a.meta = { driverAdapterError: { cause: { constraint: { fields: ["productId", "name"] } } } };
    expect(toActionError(a).fieldErrors?.name).toBe("Already exists");
    const b = p2002(undefined);
    b.meta = { driverAdapterError: { cause: { constraint: { index: "ProductVariant_productId_name_key" } } } };
    expect(toActionError(b).fieldErrors?.name).toBe("Already exists");
  });
  it("maps Forbidden/Unauthorized", () => {
    expect(toActionError(new ForbiddenError()).error).toBe("You are not allowed to do this.");
    expect(toActionError(new UnauthorizedError()).error).toBe("You are not allowed to do this.");
  });
  it("maps DomainError with field", () => {
    const r = toActionError(new DomainError("Bad price", "price"));
    expect(r.error).toBe("Bad price");
    expect(r.fieldErrors).toEqual({ price: "Bad price" });
  });
  it("maps unknown without leaking", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = toActionError(new Error("secret db detail"));
    expect(r.error).toBe("Something went wrong. Please try again.");
    spy.mockRestore();
  });
});

describe("runAction", () => {
  it("returns fieldErrors on invalid input and does not run", async () => {
    const { requirePermission } = await import("@/lib/rbac/guard");
    vi.mocked(requirePermission).mockResolvedValue(user);
    const run = vi.fn();
    const r = await runAction({ permission: "categories.manage", schema, input: { name: "" }, run });
    expect(r).toMatchObject({ ok: false, fieldErrors: { name: "Required" } });
    expect(run).not.toHaveBeenCalled();
  });
  it("returns data on success", async () => {
    const { requirePermission } = await import("@/lib/rbac/guard");
    vi.mocked(requirePermission).mockResolvedValue(user);
    const r = await runAction({ permission: "categories.manage", schema, input: { name: "x" }, run: async (i) => i.name });
    expect(r).toEqual({ ok: true, data: "x" });
  });
  it("maps P2002 thrown by run", async () => {
    const { requirePermission } = await import("@/lib/rbac/guard");
    vi.mocked(requirePermission).mockResolvedValue(user);
    const r = await runAction({
      permission: "categories.manage",
      schema,
      input: { name: "x" },
      run: async () => {
        throw p2002(["name"]);
      },
    });
    expect(r).toMatchObject({ ok: false, fieldErrors: { name: "Already exists" } });
  });
  it("maps Forbidden from the guard", async () => {
    const { requirePermission } = await import("@/lib/rbac/guard");
    vi.mocked(requirePermission).mockRejectedValue(new ForbiddenError());
    const r = await runAction({ permission: "categories.manage", schema, input: { name: "x" }, run: async () => 1 });
    expect(r).toEqual({ ok: false, error: "You are not allowed to do this." });
  });
});

describe("toHttpError", () => {
  it.each([
    [new UnauthorizedError(), 401],
    [new ForbiddenError(), 403],
    [new z.ZodError([]), 400],
    [new DomainError("x"), 400],
    [p2002(["name"]), 409],
  ])("status %#", async (e, status) => {
    const res = toHttpError(e);
    expect(res.status).toBe(status);
    expect(await res.json()).toHaveProperty("error");
  });
  it("500 for unknown", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(toHttpError(new Error("x")).status).toBe(500);
    spy.mockRestore();
  });
});

describe("any-of permissions", () => {
  it("assertAnyPermission passes with any one of the permissions", () => {
    const refunder = { ...user, permissions: ["orders.refund"] } as unknown as AuthUser;
    expect(assertAnyPermission(refunder, ["pos.sell", "orders.refund"])).toBe(refunder);
    expect(() => assertAnyPermission(refunder, ["pos.sell", "printers.manage"])).toThrow(ForbiddenError);
    expect(() => assertAnyPermission(null, ["pos.sell"])).toThrow(UnauthorizedError);
  });

  it("runAction with a permission list uses the any-of guard", async () => {
    const { requireAnyPermission, requirePermission } = await import("@/lib/rbac/guard");
    vi.mocked(requirePermission).mockClear();
    vi.mocked(requireAnyPermission).mockResolvedValue(user);
    const r = await runAction({ permission: ["pos.sell", "orders.refund"], schema, input: { name: "x" }, run: async (i) => i.name });
    expect(r).toEqual({ ok: true, data: "x" });
    expect(requireAnyPermission).toHaveBeenCalledWith(["pos.sell", "orders.refund"]);
    expect(requirePermission).not.toHaveBeenCalled();
  });
});
