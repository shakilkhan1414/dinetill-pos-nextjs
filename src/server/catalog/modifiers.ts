import type { Prisma } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { assertPermission } from "@/lib/rbac/check";
import { DomainError } from "@/server/errors";
import { inTx, money, type Db, type Tx } from "@/server/pos/db";
import { GROUP_NAME_TAKEN, GROUP_NOT_FOUND, GROUP_STALE, modifierGroupInput, type ModifierGroupInput } from "./schemas";

/** Add-on groups ("Extras", "Spice level") shared by products. Orders keep their own copy of what was chosen. */

export type ModifierGroupRow = {
  id: number;
  name: string;
  minSelect: number;
  maxSelect: number;
  sortOrder: number;
  isActive: boolean;
  options: { id: number; name: string; price: string; isActive: boolean }[];
  /** Live products that ask it. */
  products: string[];
};

const include = {
  options: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }] },
  products: { where: { product: { deletedAt: null } }, select: { product: { select: { name: true } } } },
} satisfies Prisma.ModifierGroupInclude;

export async function listModifierGroups(db: Db, user: AuthUser): Promise<ModifierGroupRow[]> {
  assertPermission(user, "products.manage");
  const rows = await db.modifierGroup.findMany({ orderBy: [{ sortOrder: "asc" }, { id: "asc" }], include });
  return rows.map((g) => ({
    id: g.id,
    name: g.name,
    minSelect: g.minSelect,
    maxSelect: g.maxSelect,
    sortOrder: g.sortOrder,
    isActive: g.isActive,
    options: g.options.map((o) => ({ id: o.id, name: o.name, price: money(o.price), isActive: o.isActive })),
    products: g.products.map((p) => p.product.name),
  }));
}

async function assertNameFree(tx: Tx, name: string, exceptId?: number) {
  const clash = await tx.modifierGroup.findUnique({ where: { name }, select: { id: true } });
  if (clash && clash.id !== exceptId) throw new DomainError(GROUP_NAME_TAKEN, "name");
}

export async function createModifierGroup(db: Db, user: AuthUser, input: ModifierGroupInput): Promise<void> {
  assertPermission(user, "products.manage");
  const { options, ...data } = modifierGroupInput.parse(input);
  await inTx(db, async (tx) => {
    await assertNameFree(tx, data.name);
    await tx.modifierGroup.create({
      data: { ...data, options: { create: options.map((o, sortOrder) => ({ name: o.name, price: o.price, isActive: o.isActive, sortOrder })) } },
    });
  });
}

/** Saves the group and its options: kept ids are updated, new ones created, missing ones deleted. */
export async function updateModifierGroup(db: Db, user: AuthUser, id: number, input: ModifierGroupInput): Promise<void> {
  assertPermission(user, "products.manage");
  const { options, ...data } = modifierGroupInput.parse(input);
  await inTx(db, async (tx) => {
    const before = await tx.modifierGroup.findUnique({ where: { id }, include: { options: true } });
    if (!before) throw new DomainError(GROUP_NOT_FOUND);
    const known = new Set(before.options.map((o) => o.id));
    const kept = options.flatMap((o) => (o.id === undefined ? [] : [o.id]));
    if (new Set(kept).size !== kept.length || kept.some((k) => !known.has(k))) throw new DomainError(GROUP_STALE);
    await assertNameFree(tx, data.name, id);
    await tx.modifierGroup.update({ where: { id }, data });
    await tx.modifierOption.deleteMany({ where: { groupId: id, id: { notIn: kept } } });
    // Park the kept names first, so two options can swap names in one save.
    for (const k of kept) await tx.modifierOption.update({ where: { id: k }, data: { name: `~${k}` } });
    for (const [sortOrder, { id: optionId, ...o }] of options.entries()) {
      if (optionId === undefined) await tx.modifierOption.create({ data: { ...o, groupId: id, sortOrder } });
      else await tx.modifierOption.update({ where: { id: optionId }, data: { ...o, sortOrder } });
    }
  });
}

export async function deleteModifierGroup(db: Db, user: AuthUser, id: number): Promise<void> {
  assertPermission(user, "products.manage");
  const { count } = await db.modifierGroup.deleteMany({ where: { id } });
  if (count === 0) throw new DomainError(GROUP_NOT_FOUND);
}
