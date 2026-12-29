import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import { authConfig } from "@/lib/auth/auth.config";
import { proxyRedirectFor } from "@/lib/rbac/routes";

// Prisma-free instance: checks only the JWT's snapshot (permissions,
// mustChangePassword). The authoritative DB check (user state, permissions,
// sessionVersion) is getSessionUser in every page guard and server action.
const { auth } = NextAuth(authConfig);

export default auth((req) => {
  const { pathname, search } = req.nextUrl;
  const target = proxyRedirectFor(pathname, search, req.auth?.authUser);
  return target ? NextResponse.redirect(new URL(target, req.nextUrl)) : NextResponse.next();
});

export const config = {
  // Skips /api and /media (public images; segment-bounded, so /apiary and /mediafoo still run), Next internals and
  // known static asset extensions only; any other path, e.g. /admin/reports.csv,
  // goes through the proxy. Backslashes are doubled so Next receives `\.`.
  // Covered by tests/proxy/matcher.test.ts.
  matcher: [
    "/((?!api(?:/|$)|media(?:/|$)|_next/static|_next/image|favicon\\.ico$|.*\\.(?:png|jpe?g|gif|svg|ico|webp|css|js|map|txt|woff2?)$).*)",
  ],
};
