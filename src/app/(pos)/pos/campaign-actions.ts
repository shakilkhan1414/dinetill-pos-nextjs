"use server";

import { z } from "zod";
import { prisma } from "@/lib/db";
import { runAction, type ActionResult } from "@/server/action";
import { posCampaigns } from "@/server/campaigns/campaigns";
import type { Campaign } from "@/server/campaigns/rules";

/** Running and upcoming campaigns, so an open till picks up new and stopped ones. */
export async function campaignsAction(): Promise<ActionResult<{ campaigns: Campaign[]; now: string }>> {
  return runAction({
    permission: "pos.sell",
    schema: z.undefined(),
    input: undefined,
    run: async (_, user) => {
      const now = new Date();
      return { campaigns: await posCampaigns(prisma, user.branchId, now), now: now.toISOString() };
    },
  });
}
