"use server";

import { unlink } from "node:fs/promises";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { runAction, type ActionResult } from "@/server/action";
import {
  createCategory,
  deleteCategory,
  reorderCategories,
  setCategoryActive,
  updateCategory,
  type CategoryRow,
} from "@/server/catalog/categories";
import { categoryInput, idSchema } from "@/server/catalog/schemas";
import { resolveMediaPath, saveImage } from "@/server/uploads";

const PERMISSION = "categories.manage" as const;
const PATH = "/admin/categories";

/**
 * Form payload: FormData (fields `name`, `countsPieces`, `isActive`, `sortOrder`,
 * optional file `image`, optional `removeImage`, and `id` for updates) or a
 * plain object matching the schema. A new file wins over `removeImage`.
 */
type Payload = FormData | Record<string, unknown>;

const bool = (v: FormDataEntryValue | null) => v === "true" || v === "on" || v === "1";

function readPayload(input: Payload): { fields: Record<string, unknown>; file: File | null } {
  if (!(input instanceof FormData)) return { fields: input ?? {}, file: null };
  const raw = input.get("image");
  const file = raw instanceof File && raw.size > 0 ? raw : null;
  const sort = input.get("sortOrder");
  const id = input.get("id");
  return {
    fields: {
      id: id === null ? undefined : Number(id),
      name: input.get("name") ?? "",
      countsPieces: bool(input.get("countsPieces")),
      isActive: bool(input.get("isActive")),
      sortOrder: sort === null || sort === "" ? Number.NaN : Number(sort),
      image: bool(input.get("removeImage")) ? null : undefined,
    },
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
  const image = await saveImage(file, "categories");
  try {
    return await save({ ...data, image });
  } catch (e) {
    const stored = resolveMediaPath(image.replace(/^\/media\//, "").split("/"));
    if (stored) await unlink(stored).catch(() => {});
    throw e;
  }
}

const updateSchema = categoryInput.extend({ id: idSchema });

export async function createCategoryAction(input: Payload): Promise<ActionResult<CategoryRow>> {
  const { fields, file } = readPayload(input);
  const result = await runAction({
    permission: PERMISSION,
    schema: categoryInput,
    input: fields,
    run: (data, user) => withImage(data, file, (d) => createCategory(prisma, user, d)),
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function updateCategoryAction(input: Payload): Promise<ActionResult<CategoryRow>> {
  const { fields, file } = readPayload(input);
  const result = await runAction({
    permission: PERMISSION,
    schema: updateSchema,
    input: fields,
    run: ({ id, ...data }, user) => withImage(data, file, (d) => updateCategory(prisma, user, id, d)),
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function toggleCategoryAction(input: { id: number; active: boolean }): Promise<ActionResult<CategoryRow>> {
  const result = await runAction({
    permission: PERMISSION,
    schema: z.object({ id: idSchema, active: z.boolean() }),
    input,
    run: ({ id, active }, user) => setCategoryActive(prisma, user, id, active),
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function deleteCategoryAction(input: { id: number }): Promise<ActionResult<null>> {
  const result = await runAction({
    permission: PERMISSION,
    schema: z.object({ id: idSchema }),
    input,
    run: async ({ id }, user) => {
      await deleteCategory(prisma, user, id);
      return null;
    },
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function reorderCategoriesAction(input: { ids: number[] }): Promise<ActionResult<null>> {
  const result = await runAction({
    permission: PERMISSION,
    schema: z.object({ ids: z.array(idSchema).min(1).max(1000) }),
    input,
    run: async ({ ids }, user) => {
      await reorderCategories(prisma, user, ids);
      return null;
    },
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}
