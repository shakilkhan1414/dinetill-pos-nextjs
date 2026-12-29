"use server";

import { AuthError } from "next-auth";
import { redirect } from "next/navigation";
import { signIn } from "@/lib/auth/config";
import { normalizeUsername } from "@/lib/auth/password";
import { loginSchema, type LoginError } from "@/lib/auth/login-schema";
import { safeNextPath } from "@/lib/auth/redirect";
import { prisma } from "@/lib/db";
import { loadAuthUser } from "@/lib/rbac/guard";
import { postLoginRedirect } from "@/lib/rbac/routes";

export type LoginActionResult = { error: LoginError } | undefined;

/**
 * Signs in with credentials. On success redirects to `next` (if it is a safe
 * relative path) or the role default; on failure returns a message key.
 */
export async function loginAction(input: {
  username: string;
  password: string;
  next?: string | null;
}): Promise<LoginActionResult> {
  const parsed = loginSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { username, password } = parsed.data;

  try {
    await signIn("credentials", { username, password, redirect: false });
  } catch (e) {
    if (e instanceof AuthError) {
      const code = (e as AuthError & { code?: string }).code;
      return { error: e.type === "CredentialsSignin" && code === "locked" ? "locked" : "invalid" };
    }
    throw e;
  }

  // Signed in: resolve the role default from the DB (the new session cookie is
  // not readable until the next request).
  const record = await prisma.user.findUnique({
    where: { username: normalizeUsername(username) },
    select: { id: true },
  });
  const user = record ? await loadAuthUser(record.id) : null;
  // A temporary password goes straight to /change-password (guards would bounce `next` there anyway).
  if (user?.mustChangePassword) redirect(postLoginRedirect(user));
  redirect(safeNextPath(input.next, user ? postLoginRedirect(user) : "/pos"));
}
