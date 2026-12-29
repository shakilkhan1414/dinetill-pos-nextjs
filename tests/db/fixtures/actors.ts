import type { AuthUser } from "@/lib/auth/login";

/**
 * The same user with a custom role that may also sell. Only cashiers sell by
 * default, but a shop can grant `pos.sell` to anyone, and many money rules
 * (refund on your own drawer, another person's open day) need such a user.
 */
export const canSell = (u: AuthUser): AuthUser => ({ ...u, permissions: [...new Set([...u.permissions, "pos.sell" as const])] });
