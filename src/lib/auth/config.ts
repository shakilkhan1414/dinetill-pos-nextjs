import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { authConfig } from "./auth.config";
import { clientIp } from "./client-ip";
import { authorizeCredentials, type AuthUser } from "./login";
import { refreshAuthToken } from "./token";

export { clientIp, UNKNOWN_IP } from "./client-ip";

/**
 * Thrown for a LOCKED result so the login page can show the lockout message.
 * Not an enumeration leak: lockout applies to unknown usernames too, and the
 * per-IP block returns the same result.
 */
export class LockedSignin extends CredentialsSignin {
  code = "locked";
}

type SignedInUser = Omit<AuthUser, "id"> & { id: string; sessionVersion: number };

export const { auth, signIn, signOut, handlers } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      credentials: { username: {}, password: {} },
      async authorize(credentials, request) {
        const result = await authorizeCredentials({
          username: String(credentials.username ?? ""),
          password: String(credentials.password ?? ""),
          ip: clientIp(request.headers),
        });
        // LOCKED → code "locked"; INVALID_CREDENTIALS → generic CredentialsSignin.
        if (!result.ok && result.error === "LOCKED") throw new LockedSignin();
        if (!result.ok) return null;
        // Auth.js's User wants a string id; we carry the full AuthUser through to jwt().
        const user: SignedInUser = { ...result.user, id: String(result.user.id), sessionVersion: result.sessionVersion };
        return user;
      },
    }),
  ],
  callbacks: {
    ...authConfig.callbacks,
    async jwt({ token, user }) {
      if (user) {
        const u = user as unknown as SignedInUser;
        token.authUser = {
          id: Number(u.id),
          username: u.username,
          name: u.name,
          role: u.role,
          branchId: u.branchId,
          permissions: u.permissions,
          mustChangePassword: u.mustChangePassword === true,
        };
        token.sv = u.sessionVersion;
        token.refreshedAt = Date.now();
        token.signedInAt = token.refreshedAt;
        return token;
      }
      return refreshAuthToken(token);
    },
  },
});
