import { describe, expect, it } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { ForbiddenError } from "@/lib/rbac/check";
import { deleteCampaign, listCampaigns, playCampaign, updateCampaign } from "@/server/campaigns/campaigns";
import { canDelete, canEdit, canPlay, canStop, type Campaign } from "@/server/campaigns/rules";
import type { Db } from "@/server/pos/db";

const c: Campaign = {
  id: 1,
  name: "Weekend",
  type: "PERCENT",
  value: "10.00",
  allProducts: true,
  productIds: [],
  startsAt: "2026-12-25T00:00:00.000Z",
  endsAt: "2026-12-27T00:00:00.000Z",
  stoppedAt: null,
};
const before = new Date("2026-12-24T00:00:00.000Z");
const during = new Date("2026-12-26T00:00:00.000Z");
const after = new Date("2026-12-28T00:00:00.000Z");
const stopped = { ...c, stoppedAt: "2026-12-25T12:00:00.000Z" };
const admin = { id: 1, branchId: 3, permissions: ["campaigns.manage"] } as unknown as AuthUser;
const other = { id: 2, branchId: 3, permissions: ["products.manage"] } as unknown as AuthUser;

/** One stored campaign; records what was written. */
function fake(row: Campaign | null) {
  const calls: Record<string, unknown>[] = [];
  const asRow = row && {
    ...row,
    value: new Prisma.Decimal(row.value),
    startsAt: new Date(row.startsAt),
    endsAt: new Date(row.endsAt),
    stoppedAt: row.stoppedAt ? new Date(row.stoppedAt) : null,
    products: [],
  };
  const db = {
    discountCampaign: {
      findFirst: async () => asRow,
      update: async (args: Record<string, unknown>) => (calls.push(args), asRow),
      deleteMany: async (args: Record<string, unknown>) => (calls.push(args), { count: row ? 1 : 0 }),
    },
  } as unknown as Db;
  return { db, calls };
}

describe("which buttons work", () => {
  it.each([
    ["scheduled", c, before, true, true],
    ["running", c, during, false, true],
    ["stopped", stopped, during, true, false],
    ["stopped and past its end", stopped, after, false, false],
    ["ended", c, after, false, false],
  ])("%s: play %#", (_, campaign, now, play, stop) => {
    expect([canPlay(campaign, now), canStop(campaign, now)]).toEqual([play, stop]);
  });
});

describe("playCampaign", () => {
  it("restarts a stopped campaign", async () => {
    const { db, calls } = fake(stopped);
    await playCampaign(db, admin, 1, during);
    expect(calls[0].data).toEqual({ stoppedAt: null });
  });
  it("starts a scheduled campaign now", async () => {
    const { db, calls } = fake(c);
    await playCampaign(db, admin, 1, before);
    expect(calls[0].data).toEqual({ stoppedAt: null, startsAt: before });
  });
  it("refuses one past its end", async () => {
    await expect(playCampaign(fake(stopped).db, admin, 1, after)).rejects.toThrow("edit its dates");
  });
});

describe("updateCampaign", () => {
  const input = { name: "New name", type: "FIXED" as const, value: "15", allProducts: true, productIds: [5], startsAt: c.startsAt, endsAt: c.endsAt };
  it("replaces the fields and the item list", async () => {
    const { db, calls } = fake(stopped);
    await updateCampaign(db, admin, 1, input, during);
    expect(calls[0]).toMatchObject({ where: { id: 1 }, data: { name: "New name", value: "15", products: { deleteMany: {}, create: [{ productId: 5 }] } } });
  });
  it("refuses while the campaign is running", async () => {
    const { db, calls } = fake(c);
    await expect(updateCampaign(db, admin, 1, input, during)).rejects.toThrow("Stop the campaign before editing it");
    expect(calls).toEqual([]);
  });
  it.each([
    ["running", c, during, false],
    ["stopped", stopped, during, true],
    ["scheduled", c, before, true],
    ["ended", c, after, true],
  ])("button for a %s campaign", (_, campaign, now, enabled) => {
    expect(canEdit(campaign, now)).toBe(enabled);
  });
  it("does not touch another branch's campaign", async () => {
    await expect(updateCampaign(fake(null).db, admin, 1, input)).rejects.toThrow("not found");
  });
});

describe("deleteCampaign", () => {
  it("deletes within the user's branch", async () => {
    const { db, calls } = fake(stopped);
    await deleteCampaign(db, admin, 1, during);
    expect(calls[0].where).toEqual({ id: 1, branchId: 3 });
  });
  it("refuses while the campaign is running", async () => {
    const { db, calls } = fake(c);
    await expect(deleteCampaign(db, admin, 1, during)).rejects.toThrow("Stop the campaign before deleting it");
    expect(calls).toEqual([]);
  });
  it.each([
    ["running", c, during, false],
    ["stopped", stopped, during, true],
    ["scheduled", c, before, true],
    ["ended", c, after, true],
  ])("button for a %s campaign", (_, campaign, now, enabled) => {
    expect(canDelete(campaign, now)).toBe(enabled);
  });
});

describe("listCampaigns", () => {
  it("keeps a row in place when its dates change: newest created first", async () => {
    let asked: unknown;
    const db = { discountCampaign: { findMany: async (a: { orderBy: unknown }) => ((asked = a.orderBy), []) } } as unknown as Db;
    await listCampaigns(db, 3);
    expect(asked).toEqual({ id: "desc" });
  });
});

describe("permission", () => {
  it("is needed to edit, delete or play", async () => {
    const { db, calls } = fake(c);
    await expect(updateCampaign(db, other, 1, {} as never)).rejects.toThrow(ForbiddenError);
    await expect(deleteCampaign(db, other, 1)).rejects.toThrow(ForbiddenError);
    await expect(playCampaign(db, other, 1)).rejects.toThrow(ForbiddenError);
    expect(calls).toEqual([]);
  });
});
