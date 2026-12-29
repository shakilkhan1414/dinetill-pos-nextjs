import type { Prisma } from "@/generated/prisma/client";
import { money, type Db } from "./db";

export type MenuVariant = {
  id: number;
  name: string;
  piecesPerUnit: number;
  price: string;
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
};
export type MenuCategory = { id: number; name: string; countsPieces: boolean; image: string | null; products: MenuProduct[] };

/** The one definition of "sellable", shared by the menu and the server-side re-check. */
export const sellableVariantWhere = {
  deletedAt: null,
  isActive: true,
  product: { deletedAt: null, isAvailable: true, category: { deletedAt: null, isActive: true } },
} satisfies Prisma.ProductVariantWhereInput;

/**
 * Sellable menu: active non-deleted categories → available non-deleted
 * products → active non-deleted variants (base price; VariantBranchPrice is
 * ignored in Phase 3). Products without a sellable variant and categories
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
            select: { id: true, name: true, piecesPerUnit: true, price: true },
          },
        },
      },
    },
  });
  return categories
    .map((c) => ({
      ...c,
      products: c.products
        .filter((p) => p.variants.length > 0)
        .map((p) => ({ ...p, variants: p.variants.map((v) => ({ ...v, price: money(v.price) })) })),
    }))
    .filter((c) => c.products.length > 0);
}
