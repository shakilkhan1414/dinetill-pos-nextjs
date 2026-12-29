import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/check";
import { requirePageUser } from "@/lib/rbac/page";
import ProductForm, { ProductFormSkeleton } from "@/components/admin/ProductForm";
import { listCategories } from "@/server/catalog/categories";
import { listModifierGroups } from "@/server/catalog/modifiers";
import { getProduct } from "@/server/catalog/products";

export const metadata: Metadata = { title: "Edit product" };

type Params = Promise<{ id: string }>;

async function EditProduct({ params }: { params: Params }) {
  const { id: raw } = await params;
  const user = await requirePageUser("products.manage", `/admin/products/${encodeURIComponent(raw)}`);
  const id = /^\d{1,9}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(id) || id <= 0) notFound();
  const [product, categories, groups] = await Promise.all([getProduct(prisma, id), listCategories(prisma, { includeInactive: true }), listModifierGroups(prisma, user)]);
  if (!product) notFound();
  return (
    <ProductForm
      product={product}
      categories={categories.map((c) => ({ id: c.id, name: c.name, countsPieces: c.countsPieces, isActive: c.isActive }))}
      groups={groups.map((g) => ({ id: g.id, name: g.name, isActive: g.isActive, options: g.options.map((o) => o.name) }))}
      canSeeMargin={hasPermission(user, "reports.financial")}
    />
  );
}

export default function EditProductPage({ params }: { params: Params }) {
  return (
    <Suspense fallback={<ProductFormSkeleton />}>
      <EditProduct params={params} />
    </Suspense>
  );
}
