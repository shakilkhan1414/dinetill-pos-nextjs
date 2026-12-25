import { ZodError } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { ForbiddenError, UnauthorizedError } from "@/lib/rbac/check";
import { GENERIC_ERROR, NOT_ALLOWED } from "./messages";
import { DomainError } from "./errors";

/** Error → JSON `{ error }` response for route handlers. */
export function toHttpError(e: unknown): Response {
  if (e instanceof UnauthorizedError) return Response.json({ error: "Please sign in." }, { status: 401 });
  if (e instanceof ForbiddenError) return Response.json({ error: NOT_ALLOWED }, { status: 403 });
  if (e instanceof ZodError) return Response.json({ error: "Invalid request." }, { status: 400 });
  if (e instanceof DomainError) return Response.json({ error: e.message }, { status: 400 });
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
    return Response.json({ error: "Already exists" }, { status: 409 });
  }
  console.error("[http] unexpected error", e);
  return Response.json({ error: GENERIC_ERROR }, { status: 500 });
}
