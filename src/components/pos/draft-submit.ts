import type { CartLine } from "./cart-store";

/**
 * Draft lines still to send after a successful "Add to order" of `sent` (a
 * snapshot of the draft at submit time). Lines added after the submit are kept;
 * a sent line whose quantity grew since keeps only the extra quantity; a sent
 * line that is unchanged (or shrank) is dropped. Pure: no React / DOM.
 */
export function remainingAfterSubmit(current: CartLine[], sent: CartLine[]): CartLine[] {
  const byKey = new Map(sent.map((l) => [l.key, l]));
  const out: CartLine[] = [];
  for (const l of current) {
    const s = byKey.get(l.key);
    if (!s) out.push(l);
    else if (l.quantity > s.quantity) out.push({ ...l, quantity: l.quantity - s.quantity });
  }
  return out;
}
