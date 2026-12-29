"use server";

import { unlink } from "node:fs/promises";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { runAction, type ActionResult } from "@/server/action";
import {
  createProduct,
  deleteProduct,
  setProductAvailability,
  setProductFlags,
  updateProduct,
  type ProductListRow,
} from "@/server/catalog/products";
import { idSchema, productInput } from "@/server/catalog/schemas";
import { resolveMediaPath, saveImage } from "@/server/uploads";

const PERMISSION = "products.manage" as const;
const PATH = "/admin/products";

/**
 * Form payload: FormData with `data` (JSON of the product incl. variants),
 * optional file `image`, optional `removeImage`, and `id` for updates — or a
 * plain object matching the schema. A new file wins over `removeImage`.
 */
type Payload = FormData | Record<string, unknown>;

function readPayload(input: Payload): { fields: Record<string, unknown>; file: File | null } {
  if (!(input instanceof FormData)) return { fields: input ?? {}, file: null };
  let fields: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(String(input.get("data") ?? "{}"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) fields = parsed as Record<string, unknown>;
  } catch {
    // Leave empty: the schema reports the missing fields.
  }
  const raw = input.get("image");
  const file = raw instanceof File && raw.size > 0 ? raw : null;
  const id = input.get("id");
  const removeImage = input.get("removeImage") === "true";
  delete fields.image; // only a fresh upload or an explicit removal can change the image
  return {
    fields: { ...fields, ...(id !== null ? { id: Number(id) } : {}), ...(removeImage ? { image: null } : {}) },
    file,
  };
}

/** Saves the new file (if any) and runs `save`; removes the stored file again if `save` fails. */
async function withImage<T extends { image?: string | null }, R>(
  data: T,
  file: File | null,
  save: (data: T) => Promise<R>,
): Promise<R> {
  if (!file) return save(data);
  const image = await saveImage(file, "products");
  try {
    return await save({ ...data, image });
  } catch (e) {
    const stored = resolveMediaPath(image.replace(/^\/media\//, "").split("/"));
    if (stored) await unlink(stored).catch(() => {});
    throw e;
  }
}

const updateSchema = z.intersection(productInput, z.object({ id: idSchema }));

const revalidate = () => revalidatePath(PATH, "layout");

export async function createProductAction(input: Payload): Promise<ActionResult<ProductListRow>> {
  const { fields, file } = readPayload(input);
  const result = await runAction({
    permission: PERMISSION,
    schema: productInput,
    input: fields,
    run: (data, user) => withImage(data, file, (d) => createProduct(prisma, user, d)),
  });
  if (result.ok) revalidate();
  return result;
}

export async function updateProductAction(input: Payload): Promise<ActionResult<ProductListRow>> {
  const { fields, file } = readPayload(input);
  const result = await runAction({
    permission: PERMISSION,
    schema: updateSchema,
    input: fields,
    run: ({ id, ...data }, user) => withImage(data, file, (d) => updateProduct(prisma, user, id, d)),
  });
  if (result.ok) revalidate();
  return result;
}

export async function setProductAvailabilityAction(input: { id: number; available: boolean }): Promise<ActionResult<ProductListRow>> {
  const result = await runAction({
    permission: PERMISSION,
    schema: z.object({ id: idSchema, available: z.boolean() }),
    input,
    run: ({ id, available }, user) => setProductAvailability(prisma, user, id, available),
  });
  if (result.ok) revalidate();
  return result;
}

export async function setProductFlagsAction(input: {
  id: number;
  isPopular?: boolean;
  isFeatured?: boolean;
}): Promise<ActionResult<ProductListRow>> {
  const result = await runAction({
    permission: PERMISSION,
    schema: z.object({ id: idSchema, isPopular: z.boolean().optional(), isFeatured: z.boolean().optional() }),
    input,
    run: ({ id, ...flags }, user) => setProductFlags(prisma, user, id, flags),
  });
  if (result.ok) revalidate();
  return result;
}

export async function deleteProductAction(input: { id: number }): Promise<ActionResult<null>> {
  const result = await runAction({
    permission: PERMISSION,
    schema: z.object({ id: idSchema }),
    input,
    run: async ({ id }, user) => {
      await deleteProduct(prisma, user, id);
      return null;
    },
  });
  if (result.ok) revalidate();
  return result;
}
