import { afterAll, describe, expect, it, vi } from "vitest";

// next-auth can't load under Vitest; only the error mapping is under test.
vi.mock("@/lib/rbac/guard", async () => ({
  ...(await vi.importActual<object>("@/lib/rbac/check")),
  requirePermission: vi.fn(),
}));
import { prisma } from "@/lib/db";
import { toActionError } from "@/server/action";

const slug = `p2002-test-${Date.now()}`;

afterAll(async () => {
  await prisma.category.deleteMany({ where: { slug } });
});

describe("P2002 mapping against the real driver adapter", () => {
  it("duplicate Category.slug -> fieldErrors.name (slug derives from name)", async () => {
    await prisma.category.create({ data: { name: "P2002 A", slug } });
    const err = await prisma.category.create({ data: { name: "P2002 B", slug } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    const r = toActionError(err);
    expect(r.fieldErrors?.name).toBe("Already exists");
    expect(r.fieldErrors?.slug).toBeUndefined();
  });
});
