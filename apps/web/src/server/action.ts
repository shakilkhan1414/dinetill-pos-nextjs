import { ZodError, type ZodType } from "zod";
import { Prisma } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import {
  ForbiddenError,
  PasswordChangeRequiredError,
  UnauthorizedError,
  requireAnyPermission,
  requirePermission,
} from "@/lib/rbac/guard";
import { DomainError } from "./errors";
import { GENERIC_ERROR, NOT_ALLOWED } from "./messages";
import type { PermissionKey } from "@/lib/rbac/permissions";

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; fieldErrors?: Record<string, string> };

export type ActionFailure = Extract<ActionResult<never>, { ok: false }>;

export { DomainError };


/** Last field of an index name like `Category_slug_key` / `ProductVariant_productId_name_key`. */
function fieldFromIndexName(name: string): string | undefined {
  const m = /^[^_]+_(.+)_key$/.exec(name);
  return (m ? m[1] : name).split("_").pop() || undefined;
}

/**
 * Unique field behind a P2002. Reads `meta.target` (engine/other adapters:
 * field array or index name), then the driver-adapter shape (MariaDB:
 * `meta.driverAdapterError.cause.constraint.{fields,index}`). Composite keys
 * map to their last field.
 */
export function uniqueField(e: Prisma.PrismaClientKnownRequestError): string | undefined {
  const meta = e.meta as
    | {
        target?: unknown;
        driverAdapterError?: { cause?: { constraint?: { fields?: unknown; index?: unknown } } };
      }
    | undefined;
  const t = meta?.target;
  if (Array.isArray(t) && typeof t.at(-1) === "string") return t.at(-1) as string;
  if (typeof t === "string") return fieldFromIndexName(t);
  const c = meta?.driverAdapterError?.cause?.constraint;
  if (Array.isArray(c?.fields) && typeof c.fields.at(-1) === "string") return c.fields.at(-1) as string;
  if (typeof c?.index === "string") return fieldFromIndexName(c.index);
  return undefined;
}

function isP2002(e: unknown): e is Prisma.PrismaClientKnownRequestError {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

/** Maps any thrown value to a user-safe failure result. */
export function toActionError(e: unknown): ActionFailure {
  if (e instanceof ZodError) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of e.issues) {
      const key = issue.path.join(".") || "_";
      fieldErrors[key] ??= issue.message;
    }
    return { ok: false, error: "Please check the highlighted fields.", fieldErrors };
  }
  if (e instanceof PasswordChangeRequiredError) return { ok: false, error: e.message };
  if (e instanceof UnauthorizedError || e instanceof ForbiddenError) return { ok: false, error: NOT_ALLOWED };
  if (e instanceof DomainError) {
    return e.field
      ? { ok: false, error: e.message, fieldErrors: { [e.field]: e.message } }
      : { ok: false, error: e.message };
  }
  if (isP2002(e)) {
    const raw = uniqueField(e);
    // A slug is derived from the name, so a duplicate-slug race is a name clash to the user.
    const field = raw === "slug" ? "name" : raw;
    return field
      ? { ok: false, error: "Already exists", fieldErrors: { [field]: "Already exists" } }
      : { ok: false, error: "Already exists" };
  }
  console.error("[action] unexpected error", e);
  return { ok: false, error: GENERIC_ERROR };
}

/** Permission check → input validation → run, with every failure mapped to an ActionResult. */
export async function runAction<I, T>(opts: {
  /** One permission, or a list of which any one is enough. */
  permission: PermissionKey | readonly PermissionKey[];
  schema: ZodType<I>;
  input: unknown;
  run: (input: I, user: AuthUser) => Promise<T>;
}): Promise<ActionResult<T>> {
  try {
    const p = opts.permission;
    const user = typeof p === "string" ? await requirePermission(p) : await requireAnyPermission(p);
    const input = opts.schema.parse(opts.input);
    return { ok: true, data: await opts.run(input, user) };
  } catch (e) {
    return toActionError(e);
  }
}
