import Decimal from "decimal.js";
import { z } from "zod";

/**
 * Add-on rules (no DB / Node / Next imports), shared by the till preview and the
 * order service: which options may be chosen, and what they add to the price.
 */

export type MenuModifierOption = { id: number; name: string; price: string };
export type MenuModifierGroup = {
  id: number;
  name: string;
  /** 0 = optional. */
  minSelect: number;
  maxSelect: number;
  options: MenuModifierOption[];
};

/** A chosen option as stored on the order line. */
export type LineModifier = { group: string; name: string; price: string };

const lineModifiers = z.array(z.object({ group: z.string(), name: z.string(), price: z.string() }));

/** Stored JSON → modifiers; anything unreadable counts as none. */
export function readModifiers(json: unknown): LineModifier[] {
  // MariaDB keeps JSON as text, which some drivers hand back unparsed.
  let value = json;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  const r = lineModifiers.safeParse(value);
  return r.success ? r.data : [];
}

/** What is wrong with the choice, or null. Unknown and repeated options are refused too. */
export function modifierError(groups: MenuModifierGroup[], optionIds: readonly number[]): string | null {
  const known = new Set(groups.flatMap((g) => g.options.map((o) => o.id)));
  if (new Set(optionIds).size !== optionIds.length || optionIds.some((id) => !known.has(id))) {
    return "One of the add-ons is no longer available";
  }
  for (const g of groups) {
    const n = g.options.filter((o) => optionIds.includes(o.id)).length;
    // A group whose options are all switched off can't be required.
    const min = Math.min(g.minSelect, g.options.length);
    if (n < min) return min === 1 ? `Choose ${g.name}` : `Choose at least ${min} from ${g.name}`;
    if (n > g.maxSelect) return `Choose at most ${g.maxSelect} from ${g.name}`;
  }
  return null;
}

/** The chosen options in menu order. */
export function chosenModifiers(groups: MenuModifierGroup[], optionIds: readonly number[]): LineModifier[] {
  return groups.flatMap((g) =>
    g.options.filter((o) => optionIds.includes(o.id)).map((o) => ({ group: g.name, name: o.name, price: o.price })),
  );
}

export function priceWithModifiers(base: string, modifiers: readonly LineModifier[]): string {
  return modifiers.reduce((sum, m) => sum.plus(m.price), new Decimal(base)).toFixed(2);
}

/** Two lines are the same item only when their add-ons and note match too. */
export const customisationKey = (modifiers: readonly LineModifier[], note: string | null | undefined): string =>
  JSON.stringify([modifiers.map((m) => [m.group, m.name, m.price]), (note ?? "").trim()]);

/** "Extra cheese, No ice" */
export const modifierText = (modifiers: readonly LineModifier[]): string => modifiers.map((m) => m.name).join(", ");
