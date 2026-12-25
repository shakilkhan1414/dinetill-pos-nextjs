import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { DomainError } from "@/server/errors";
import { getSessionReport } from "@/server/register/report";
import SessionDetail, { SessionDetailSkeleton } from "../SessionDetail";

export const metadata: Metadata = { title: "Shift · Momobucks POS" };

type Params = Promise<{ id: string }>;

async function Shift({ params }: { params: Params }) {
  const { id: raw } = await params;
  const user = await requirePageUser("register.manage", `/admin/register/${encodeURIComponent(raw)}`);
  const id = /^\d{1,9}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(id) || id <= 0) notFound();
  const report = await getSessionReport(prisma, user, id).catch((e: unknown) => {
    if (e instanceof DomainError) notFound();
    throw e;
  });
  return <SessionDetail report={report} />;
}

export default function ShiftPage({ params }: { params: Params }) {
  return (
    <Suspense fallback={<SessionDetailSkeleton />}>
      <Shift params={params} />
    </Suspense>
  );
}
