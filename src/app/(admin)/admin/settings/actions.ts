"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { runAction, type ActionResult } from "@/server/action";
import { getBackupStatus, type BackupStatus } from "@/server/settings/backup";
import { settingsInput, type SettingsInput } from "@/server/settings/schemas";
import { setShopLogo, updateSettings, type SettingsView } from "@/server/settings/settings";
import { removeMediaFile, saveImage } from "@/server/uploads";

/** Shop settings panel actions (`settings.manage`; the services re-check it). */

const PERMISSION = "settings.manage" as const;
const PATH = "/admin/settings";

function revalidate() {
  revalidatePath(PATH);
  // Shop name, tax and receipt texts show up on the POS and printers pages.
  revalidatePath("/pos");
  revalidatePath("/admin/printers");
}

export async function saveSettingsAction(input: SettingsInput): Promise<ActionResult<SettingsView>> {
  const result = await runAction({
    permission: PERMISSION,
    schema: settingsInput,
    input,
    // Parsed output is a valid input again (idempotent transforms).
    run: (data, user) => updateSettings(prisma, user, data as SettingsInput),
  });
  if (result.ok) revalidate();
  return result;
}

/** Stores the uploaded `image` as the shop logo, or removes the logo when there is none; the old file is deleted. */
export async function saveLogoAction(form: FormData): Promise<ActionResult<{ logo: string | null }>> {
  const raw = form instanceof FormData ? form.get("image") : null;
  const file = raw instanceof File && raw.size > 0 ? raw : null;
  const result = await runAction({
    permission: PERMISSION,
    schema: z.object({}),
    input: {},
    run: async (_, user) => {
      const logo = file ? await saveImage(file, "shop") : null;
      let old: string | null;
      try {
        old = await setShopLogo(prisma, user, logo);
      } catch (e) {
        await removeMediaFile(logo);
        throw e;
      }
      await removeMediaFile(old);
      return { logo };
    },
  });
  if (result.ok) revalidate();
  return result;
}

export async function backupStatusAction(): Promise<ActionResult<BackupStatus>> {
  return runAction({
    permission: PERMISSION,
    schema: z.object({}),
    input: {},
    run: (_, user) => getBackupStatus(prisma, user),
  });
}
