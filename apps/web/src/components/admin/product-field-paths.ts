const TOP_LEVEL = new Set(["categoryId", "name", "description", "prepNote", "sortOrder", "variants"]);
const VARIANT_PATH = /^variants\.\d+\.(name|piecesPerUnit|price|costPrice|sku)$/;

/** True only for server field-error keys that ProductForm actually renders an error for. */
export function isRenderedProductField(key: string): boolean {
  return TOP_LEVEL.has(key) || VARIANT_PATH.test(key);
}
