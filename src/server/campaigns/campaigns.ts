import type { Prisma } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { assertPermission } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { money, type Db } from "@/server/pos/db";
import { campaignInput, canDelete, canEdit, canPlay, type Campaign, type CampaignInput } from "./rules";

const include = { products: { select: { productId: true } } } satisfies Prisma.DiscountCampaignInclude;

function toCampaign(r: Prisma.DiscountCampaignGetPayload<{ include: typeof include }>): Campaign {
  return {
    id: r.id,
    name: r.name,
    type: r.type === "FIXED" ? "FIXED" : "PERCENT",
    value: money(r.value),
    allProducts: r.allProducts,
    productIds: r.products.map((p) => p.productId),
    startsAt: r.startsAt.toISOString(),
    endsAt: r.endsAt.toISOString(),
    stoppedAt: r.stoppedAt?.toISOString() ?? null,
  };
}

/** Every campaign of the branch, newest first (admin page). */
export async function listCampaigns(db: Db, branchId: number): Promise<Campaign[]> {
  const rows = await db.discountCampaign.findMany({ where: { branchId }, orderBy: { id: "desc" }, include });
  return rows.map(toCampaign);
}

/** Running and upcoming campaigns: what the till and the order services need. */
export async function posCampaigns(db: Db, branchId: number, now: Date): Promise<Campaign[]> {
  const rows = await db.discountCampaign.findMany({ where: { branchId, stoppedAt: null, endsAt: { gt: now } }, include });
  return rows.map(toCampaign);
}

export async function createCampaign(db: Db, user: AuthUser, input: CampaignInput): Promise<Campaign> {
  assertPermission(user, "campaigns.manage");
  const data = campaignInput.parse(input);
  const row = await db.discountCampaign.create({
    data: {
      branchId: user.branchId,
      name: data.name,
      type: data.type,
      value: data.value,
      allProducts: data.allProducts,
      startsAt: new Date(data.startsAt),
      endsAt: new Date(data.endsAt),
      products: { create: [...new Set(data.productIds)].map((productId) => ({ productId })) },
    },
    include,
  });
  return toCampaign(row);
}

export async function stopCampaign(db: Db, user: AuthUser, id: number, now = new Date()): Promise<void> {
  assertPermission(user, "campaigns.manage");
  const { count } = await db.discountCampaign.updateMany({
    where: { id, branchId: user.branchId, stoppedAt: null },
    data: { stoppedAt: now },
  });
  if (count === 0) throw new DomainError("This campaign is already stopped");
}

const NOT_FOUND = "Campaign not found";

async function findOwn(db: Db, user: AuthUser, id: number) {
  const row = await db.discountCampaign.findFirst({ where: { id, branchId: user.branchId }, include });
  if (!row) throw new DomainError(NOT_FOUND);
  return row;
}

/** Orders already placed keep the discount stored on their lines. */
export async function updateCampaign(db: Db, user: AuthUser, id: number, input: CampaignInput, now = new Date()): Promise<Campaign> {
  assertPermission(user, "campaigns.manage");
  const data = campaignInput.parse(input);
  if (!canEdit(toCampaign(await findOwn(db, user, id)), now)) throw new DomainError("Stop the campaign before editing it");
  const row = await db.discountCampaign.update({
    where: { id },
    data: {
      name: data.name,
      type: data.type,
      value: data.value,
      allProducts: data.allProducts,
      startsAt: new Date(data.startsAt),
      endsAt: new Date(data.endsAt),
      products: { deleteMany: {}, create: [...new Set(data.productIds)].map((productId) => ({ productId })) },
    },
    include,
  });
  return toCampaign(row);
}

export async function playCampaign(db: Db, user: AuthUser, id: number, now = new Date()): Promise<void> {
  assertPermission(user, "campaigns.manage");
  const c = toCampaign(await findOwn(db, user, id));
  if (now.getTime() >= Date.parse(c.endsAt)) throw new DomainError("This campaign has ended. Edit its dates first.");
  if (!canPlay(c, now)) throw new DomainError("This campaign is already running");
  const early = Date.parse(c.startsAt) > now.getTime();
  await db.discountCampaign.update({ where: { id }, data: { stoppedAt: null, ...(early ? { startsAt: now } : {}) } });
}

export async function deleteCampaign(db: Db, user: AuthUser, id: number, now = new Date()): Promise<void> {
  assertPermission(user, "campaigns.manage");
  if (!canDelete(toCampaign(await findOwn(db, user, id)), now)) throw new DomainError("Stop the campaign before deleting it");
  const { count } = await db.discountCampaign.deleteMany({ where: { id, branchId: user.branchId } });
  if (count === 0) throw new DomainError(NOT_FOUND);
}
