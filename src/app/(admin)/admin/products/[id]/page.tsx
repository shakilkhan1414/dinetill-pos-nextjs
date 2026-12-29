import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/check";
import { requirePageUser } from "@/lib/rbac/page";
import ProductForm, { ProductFormSkeleton } from "@/components/admin/ProductForm";
import { listCategories } from "@/server/catalog/categories";
import { getProduct } from "@/server/catalog/products";

export const metadata: Metadata = { title: "Edit product · DineTill POS" };

type Params = Promise<{ id: string }>;

async function EditProduct({ params }: { params: Params }) {
  const { id: raw } = await params;
  const user = await requirePageUser("products.manage", `/admin/products/${encodeURIComponent(raw)}`);
  const id = /^\d{1,9}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(id) || id <= 0) notFound();
  const [product, categories] = await Promise.all([getProduct(prisma, id), listCategories(prisma, { includeInactive: true })]);
  if (!product) notFound();
  return (
    <ProductForm
      product={product}
      categories={categories.map((c) => ({ id: c.id, name: c.name, countsPieces: c.countsPieces, isActive: c.isActive }))}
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
