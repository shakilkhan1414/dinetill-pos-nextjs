import type { Metadata } from "next";
import { Suspense } from "react";
import Box from "@mui/material/Box";
import Skeleton from "@mui/material/Skeleton";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/rbac/page";
import { getBackupStatus } from "@/server/settings/backup";
import { getSettings } from "@/server/settings/settings";
import SettingsClient from "./SettingsClient";
import { parseSettingsTab } from "./tabs";

export const metadata: Metadata = { title: "Settings · Momobucks POS" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function Settings({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser("settings.manage", "/admin/settings");
  const sp = await searchParams;
  const tab = parseSettingsTab(sp.tab);
  const [settings, backup] = await Promise.all([getSettings(prisma, user), getBackupStatus(prisma, user)]);
  return <SettingsClient settings={settings} backup={backup} initialTab={tab} />;
}

function SettingsSkeleton() {
  return (
    <Box sx={{ maxWidth: 960 }} aria-busy="true" aria-label="Loading settings">
      <Skeleton variant="rounded" width={120} height={16} sx={{ mb: 1 }} />
      <Skeleton variant="rounded" width={240} height={40} sx={{ mb: 4 }} />
      <Skeleton variant="rounded" height={48} sx={{ mb: 2, borderRadius: "14px" }} />
      <Skeleton variant="rounded" height={420} sx={{ borderRadius: "14px" }} />
    </Box>
  );
}

export default function SettingsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<SettingsSkeleton />}>
      <Settings searchParams={searchParams} />
    </Suspense>
  );
}
