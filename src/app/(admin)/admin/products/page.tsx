import type { Metadata } from "next";
import { Suspense } from "react";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { listCategories } from "@/server/catalog/categories";
import { listProducts, type ProductFilter } from "@/server/catalog/products";
import PageSkeleton from "@/components/admin/PageSkeleton";
import ProductsClient from "./ProductsClient";

export const metadata: Metadata = { title: "Products" };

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
    />
  );
}

export default function ProductsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<PageSkeleton label="products" filters rowHeight={64} />}>
      <Products searchParams={searchParams} />
    </Suspense>
  );
}
