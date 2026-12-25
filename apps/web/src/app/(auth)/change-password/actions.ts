"use server";

import { headers } from "next/headers";
import { clientIp } from "@/lib/auth/client-ip";
import { signOut } from "@/lib/auth/config";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/rbac/guard";
import { toActionError, type ActionFailure } from "@/server/action";
import { changeOwnPassword } from "@/server/account/password";
import { changePasswordSchema } from "@/server/account/schemas";

/**
 * Changes the signed-in user's own password. Deliberately not `runAction`
 * with a permission: an account with a temporary password (mustChangePassword)
 * has to reach it. It still requires a live session (getSessionUser checks the
 * user and its sessionVersion). On success every session of the account is
 * revoked, so this one is signed out and sent to the login page.
 */
export async function changePasswordAction(input: unknown): Promise<ActionFailure | undefined> {
  try {
    const user = await getSessionUser();
    if (!user) return { ok: false, error: "Your session has ended. Please sign in again." };
    const data = changePasswordSchema.parse(input);
    await changeOwnPassword(prisma, user, data, { ip: clientIp(await headers()) });
  } catch (e) {
    return toActionError(e);
  }
  await signOut({ redirectTo: "/login?changed=1" });
}
