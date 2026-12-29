import type { Prisma } from "@/generated/prisma/client";
import { money, type Db } from "./db";
import type { MenuModifierGroup } from "./modifiers";

export type MenuVariant = {
  id: number;
  name: string;
  piecesPerUnit: number;
  price: string;
  sku: string | null;
  /** Units left of a counted item; null = not counted. */
  stock: number | null;
  /** Set by the till while a campaign discounts this size. */
  salePrice?: string;
};
export type MenuProduct = {
  id: number;
  name: string;
  image: string | null;
  isPopular: boolean;
  isFeatured: boolean;
  prepNote: string | null;
  variants: MenuVariant[];
  modifierGroups: MenuModifierGroup[];
};
export type MenuCategory = { id: number; name: string; countsPieces: boolean; image: string | null; products: MenuProduct[] };

/** A product's usable add-on groups, in the order they are asked. */
export const modifierGroupArgs = {
  where: { group: { isActive: true, options: { some: { isActive: true } } } },
  orderBy: [{ sortOrder: "asc" }, { group: { sortOrder: "asc" } }, { groupId: "asc" }],
  select: {
    group: {
      select: {
        id: true,
        name: true,
        minSelect: true,
        maxSelect: true,
        options: {
          where: { isActive: true },
          orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
          select: { id: true, name: true, price: true },
        },
      },
    },
  },
} satisfies Prisma.Product$modifierGroupsArgs;

export const toMenuGroups = (rows: Prisma.ProductModifierGroupGetPayload<typeof modifierGroupArgs>[]): MenuModifierGroup[] =>
  rows.map(({ group }) => ({ ...group, options: group.options.map((o) => ({ ...o, price: money(o.price) })) }));

/** The one definition of "sellable", shared by the menu and the server-side re-check. */
export const sellableVariantWhere = {
  deletedAt: null,
  isActive: true,
  product: { deletedAt: null, isAvailable: true, category: { deletedAt: null, isActive: true } },
} satisfies Prisma.ProductVariantWhereInput;

/**
 * Sellable menu: active non-deleted categories → available non-deleted
 * products → active non-deleted variants. Products without a sellable variant and categories
 * without a sellable product are omitted.
 */
export async function getSellableMenu(db: Db): Promise<MenuCategory[]> {
  const categories = await db.category.findMany({
    where: { deletedAt: null, isActive: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      countsPieces: true,
      image: true,
      products: {
        where: { deletedAt: null, isAvailable: true },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        select: {
          id: true,
          name: true,
          image: true,
          isPopular: true,
          isFeatured: true,
          prepNote: true,
          variants: {
            where: { deletedAt: null, isActive: true },
            orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
            select: { id: true, name: true, piecesPerUnit: true, price: true, sku: true, trackStock: true, stockQty: true },
          },
          modifierGroups: modifierGroupArgs,
        },
      },
    },
  });
  return categories
    .map((c) => ({
      ...c,
      products: c.products
        .filter((p) => p.variants.length > 0)
        .map((p) => ({
          ...p,
          modifierGroups: toMenuGroups(p.modifierGroups),
          variants: p.variants.map(({ trackStock, stockQty, ...v }) => ({ ...v, price: money(v.price), stock: trackStock ? stockQty : null })),
        })),
    }))
    .filter((c) => c.products.length > 0);
}
