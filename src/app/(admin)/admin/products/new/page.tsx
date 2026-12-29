import type { Metadata } from "next";
import { Suspense } from "react";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/check";
import { requirePageUser } from "@/lib/rbac/page";
import ProductForm, { ProductFormSkeleton } from "@/components/admin/ProductForm";
import { listCategories } from "@/server/catalog/categories";
import { listModifierGroups } from "@/server/catalog/modifiers";

export const metadata: Metadata = { title: "New product" };

async function NewProduct() {
  const user = await requirePageUser("products.manage", "/admin/products/new");
  const [categories, groups] = await Promise.all([listCategories(prisma, { includeInactive: true }), listModifierGroups(prisma, user)]);
  return (
    <ProductForm
      product={null}
      categories={categories.map((c) => ({ id: c.id, name: c.name, countsPieces: c.countsPieces, isActive: c.isActive }))}
      groups={groups.map((g) => ({ id: g.id, name: g.name, isActive: g.isActive, options: g.options.map((o) => o.name) }))}
      canSeeMargin={hasPermission(user, "reports.financial")}
    />
  );
}

export default function NewProductPage() {
  return (
    <Suspense fallback={<ProductFormSkeleton />}>
      <NewProduct />
    </Suspense>
  );
}
