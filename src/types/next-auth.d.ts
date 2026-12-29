import type { AuthUser } from "@/lib/auth/login";

declare module "next-auth" {
  interface Session {
    /** Our user snapshot (id is numeric, so it lives beside Auth.js's `user`). */
    authUser?: AuthUser;
    /** The token's session version (see JWT.sv); compared with the DB by getSessionUser. */
    sv?: number;
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    authUser?: AuthUser;
    /** Epoch ms of the last DB re-check of `authUser`. */
    refreshedAt?: number;
    /** Epoch ms of sign-in; the session ends `sessionTimeoutMinutes` later. */
    signedInAt?: number;
    /** User.sessionVersion at sign-in; missing on older tokens (= 0). */
    sv?: number;
  }
}
