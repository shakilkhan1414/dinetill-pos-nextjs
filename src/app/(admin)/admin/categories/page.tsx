import type { Metadata } from "next";
import { Suspense } from "react";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { listCategories } from "@/server/catalog/categories";
import PageSkeleton from "@/components/admin/PageSkeleton";
import CategoriesClient from "./CategoriesClient";

export const metadata: Metadata = { title: "Categories" };

async function Categories() {
  await requirePageUser("categories.manage", "/admin/categories");
  const rows = await listCategories(prisma, { includeInactive: true });
  return <CategoriesClient rows={rows} />;
}

export default function CategoriesPage() {
  return (
    <Suspense fallback={<PageSkeleton label="categories" rowHeight={64} />}>
      <Categories />
    </Suspense>
  );
}
