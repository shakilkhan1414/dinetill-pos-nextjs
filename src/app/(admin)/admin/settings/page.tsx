import type { Metadata } from "next";
import { Suspense } from "react";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { getBackupStatus } from "@/server/settings/backup";
import { getSettings } from "@/server/settings/settings";
import PageSkeleton from "@/components/admin/PageSkeleton";
import SettingsClient from "./SettingsClient";
import { parseSettingsTab } from "./tabs";

export const metadata: Metadata = { title: "Settings" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function Settings({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser("settings.manage", "/admin/settings");
  const sp = await searchParams;
  const tab = parseSettingsTab(sp.tab);
  const [settings, backup] = await Promise.all([getSettings(prisma, user), getBackupStatus(prisma, user)]);
  return <SettingsClient settings={settings} backup={backup} initialTab={tab} />;
}

export default function SettingsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<PageSkeleton label="settings" rows={1} rowHeight={420} />}>
      <Settings searchParams={searchParams} />
    </Suspense>
  );
}
