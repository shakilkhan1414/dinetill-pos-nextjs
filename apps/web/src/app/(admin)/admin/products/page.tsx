import type { Metadata } from "next";
import { Suspense } from "react";
import Box from "@mui/material/Box";
import Skeleton from "@mui/material/Skeleton";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { listCategories } from "@/server/catalog/categories";
import { listProducts, type ProductFilter } from "@/server/catalog/products";
import ProductsClient from "./ProductsClient";

export const metadata: Metadata = { title: "Products · Momobucks POS" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

function parseFilter(sp: Record<string, string | string[] | undefined>): Required<Pick<ProductFilter, "status">> & ProductFilter {
  const search = one(sp.q)?.trim().slice(0, 80) || undefined;
  const cat = Number(one(sp.category));
  const status = one(sp.status);
  return {
    search,
    categoryId: Number.isInteger(cat) && cat > 0 ? cat : undefined,
    status: status === "available" || status === "unavailable" ? status : "all",
  };
}

async function Products({ searchParams }: { searchParams: SearchParams }) {
  await requirePageUser("products.manage", "/admin/products");
  const sp = await searchParams;
  const filter = parseFilter(sp);
  const [rows, categories, total] = await Promise.all([
    listProducts(prisma, filter),
    listCategories(prisma, { includeInactive: true }),
    prisma.product.count({ where: { deletedAt: null } }),
  ]);
  return (
    <ProductsClient
      rows={rows}
      categories={categories.map((c) => ({ id: c.id, name: c.name }))}
      filter={{ search: filter.search ?? "", categoryId: filter.categoryId ?? null, status: filter.status }}
      total={total}
      saved={one(sp.saved)?.slice(0, 120) ?? null}
    />
  );
}

function ProductsSkeleton() {
  return (
    <Box sx={{ maxWidth: 1240 }} aria-busy="true" aria-label="Loading products">
      <Skeleton variant="rounded" width={120} height={16} sx={{ mb: 1 }} />
      <Skeleton variant="rounded" width={260} height={40} sx={{ mb: 3 }} />
      <Skeleton variant="rounded" height={56} sx={{ mb: 2, borderRadius: "14px" }} />
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} variant="rounded" height={64} sx={{ mb: 1, borderRadius: "14px" }} />
      ))}
    </Box>
  );
}

export default function ProductsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<ProductsSkeleton />}>
      <Products searchParams={searchParams} />
    </Suspense>
  );
}
