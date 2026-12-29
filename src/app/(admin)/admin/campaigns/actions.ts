"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { runAction, type ActionResult } from "@/server/action";
import { createCampaign, deleteCampaign, playCampaign, stopCampaign, updateCampaign } from "@/server/campaigns/campaigns";
import { campaignInput, type Campaign, type CampaignInput } from "@/server/campaigns/rules";

const PERMISSION = "campaigns.manage" as const;
const PATH = "/admin/campaigns";

export async function createCampaignAction(input: CampaignInput): Promise<ActionResult<Campaign>> {
  const result = await runAction({
    permission: PERMISSION,
    schema: campaignInput,
    input,
    run: (data, user) => createCampaign(prisma, user, data),
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

const campaignId = z.number().int().positive();

export async function updateCampaignAction(id: number, input: CampaignInput): Promise<ActionResult<Campaign>> {
  const result = await runAction({
    permission: PERMISSION,
    schema: campaignInput,
    input,
    run: (data, user) => updateCampaign(prisma, user, campaignId.parse(id), data),
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

async function onCampaign(id: number, change: (user: Parameters<typeof stopCampaign>[1], id: number) => Promise<void>): Promise<ActionResult<null>> {
  const result = await runAction({
    permission: PERMISSION,
    schema: campaignId,
    input: id,
    run: async (parsed, user) => {
      await change(user, parsed);
      return null;
    },
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function stopCampaignAction(id: number): Promise<ActionResult<null>> {
  return onCampaign(id, (user, c) => stopCampaign(prisma, user, c));
}

export async function playCampaignAction(id: number): Promise<ActionResult<null>> {
  return onCampaign(id, (user, c) => playCampaign(prisma, user, c));
}

export async function deleteCampaignAction(id: number): Promise<ActionResult<null>> {
  return onCampaign(id, (user, c) => deleteCampaign(prisma, user, c));
}
