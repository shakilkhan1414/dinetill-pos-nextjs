import type { Metadata } from "next";
import { Suspense } from "react";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/check";
import { requirePageUser } from "@/lib/rbac/page";
import ProductForm, { ProductFormSkeleton } from "@/components/admin/ProductForm";
import { listCategories } from "@/server/catalog/categories";

export const metadata: Metadata = { title: "New product · DineTill POS" };

async function NewProduct() {
  const user = await requirePageUser("products.manage", "/admin/products/new");
  const categories = await listCategories(prisma, { includeInactive: true });
  return (
    <ProductForm
      product={null}
      categories={categories.map((c) => ({ id: c.id, name: c.name, countsPieces: c.countsPieces, isActive: c.isActive }))}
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
