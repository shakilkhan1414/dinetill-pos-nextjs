import type { Metadata } from "next";
import { Suspense } from "react";
import Box from "@mui/material/Box";
import Skeleton from "@mui/material/Skeleton";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { listCategories } from "@/server/catalog/categories";
import CategoriesClient from "./CategoriesClient";

export const metadata: Metadata = { title: "Categories · Momobucks POS" };

async function Categories() {
  await requirePageUser("categories.manage", "/admin/categories");
  const rows = await listCategories(prisma, { includeInactive: true });
  return <CategoriesClient rows={rows} />;
}

function CategoriesSkeleton() {
  return (
    <Box sx={{ maxWidth: 1080 }} aria-busy="true" aria-label="Loading categories">
      <Skeleton variant="rounded" width={120} height={16} sx={{ mb: 1 }} />
      <Skeleton variant="rounded" width={260} height={40} sx={{ mb: 4 }} />
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} variant="rounded" height={56} sx={{ mb: 1, borderRadius: "14px" }} />
      ))}
    </Box>
  );
}

export default function CategoriesPage() {
  return (
    <Suspense fallback={<CategoriesSkeleton />}>
      <Categories />
    </Suspense>
  );
}
