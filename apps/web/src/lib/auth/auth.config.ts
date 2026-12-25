import type { NextAuthConfig } from "next-auth";
import { safeNextPath } from "./redirect";

/**
 * Cookie/JWT lifetime: the largest allowed ShopSettings.sessionTimeoutMinutes
 * (10080 = 7 days). The configured session length itself is enforced from the
 * sign-in time by the jwt callback in `config.ts` (see `refreshAuthToken`),
 * which reads the setting (cached 60 s) — this Prisma-free config cannot.
 */
export const SESSION_MAX_AGE_SECONDS = 10080 * 60;

/**
 * Prisma-free Auth.js config shared by the proxy and the full config. The proxy
 * only decodes the JWT; the DB re-check lives in `config.ts`'s jwt callback.
 */
export const authConfig = {
  // Self-hosted on the shop LAN (no fixed public URL).
  trustHost: true,
  session: { strategy: "jwt", maxAge: SESSION_MAX_AGE_SECONDS },
  pages: { signIn: "/login" },
  providers: [],
  callbacks: {
    /** Same-origin only: relative paths go through safeNextPath, absolute URLs must match baseUrl. */
    redirect({ url, baseUrl }) {
      if (url === "/login") return baseUrl + url;
      if (url.startsWith("/")) {
        const safe = safeNextPath(url, "/");
        return safe === "/" && url !== "/" ? baseUrl : baseUrl + safe;
      }
      try {
        return new URL(url).origin === new URL(baseUrl).origin ? url : baseUrl;
      } catch {
        return baseUrl;
      }
    },
    session({ session, token }) {
      session.authUser = token.authUser;
      // Server-side only consumer: getSessionUser compares it with the DB.
      session.sv = token.sv;
      return session;
    },
  },
} satisfies NextAuthConfig;
