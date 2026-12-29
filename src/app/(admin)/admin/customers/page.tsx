import type { Metadata } from "next";
import { Suspense } from "react";
import PageSkeleton from "@/components/admin/PageSkeleton";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { listCustomers } from "@/server/customers/customers";
import { CUSTOMER_SORTS, customerListFilter } from "@/server/customers/schemas";
import CustomersClient from "./CustomersClient";

export const metadata: Metadata = { title: "Customers" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function Customers({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser("customers.manage", "/admin/customers");
  const p = await searchParams;
  const one = (k: string) => (typeof p[k] === "string" ? (p[k] as string) : undefined);
  const parsed = customerListFilter.safeParse({
    search: one("q"),
    sort: CUSTOMER_SORTS.find((s) => s === one("sort")),
    page: Number(one("page")) || 1,
    pageSize: Number(one("size")) || 25,
  });
  const filter = parsed.success ? parsed.data : customerListFilter.parse({});
  const list = await listCustomers(prisma, user, filter);
  return <CustomersClient list={list} filter={{ search: filter.search ?? "", sort: filter.sort, page: filter.page, pageSize: filter.pageSize }} />;
}

export default function CustomersPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<PageSkeleton label="customers" filters />}>
      <Customers searchParams={searchParams} />
    </Suspense>
  );
}
