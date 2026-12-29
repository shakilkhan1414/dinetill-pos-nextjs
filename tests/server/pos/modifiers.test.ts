import { describe, expect, it } from "vitest";
import { chosenModifiers, customisationKey, modifierError, modifierText, priceWithModifiers, readModifiers, type MenuModifierGroup } from "@/server/pos/modifiers";

const groups: MenuModifierGroup[] = [
  { id: 1, name: "Spice level", minSelect: 1, maxSelect: 1, options: [{ id: 11, name: "Mild", price: "0.00" }, { id: 12, name: "Hot", price: "0.00" }] },
  { id: 2, name: "Extras", minSelect: 0, maxSelect: 2, options: [{ id: 21, name: "Cheese", price: "30.00" }, { id: 22, name: "Egg", price: "20.00" }, { id: 23, name: "Sauce", price: "10.50" }] },
];

describe("add-on rules", () => {
  it("wants the required choice and limits the rest", () => {
    expect(modifierError(groups, [11])).toBeNull();
    expect(modifierError(groups, [11, 21, 22])).toBeNull();
    expect(modifierError(groups, [21])).toBe("Choose Spice level");
    expect(modifierError(groups, [11, 12])).toBe("Choose at most 1 from Spice level");
    expect(modifierError(groups, [11, 21, 22, 23])).toBe("Choose at most 2 from Extras");
  });
  it("refuses unknown and repeated options", () => {
    expect(modifierError(groups, [11, 99])).toMatch(/no longer available/);
    expect(modifierError(groups, [11, 21, 21])).toMatch(/no longer available/);
  });
  it("doesn't block a sale on a required group whose options are all switched off", () => {
    expect(modifierError([{ ...groups[0], options: [] }], [])).toBeNull();
  });
  it("prices and names the choice in menu order", () => {
    const chosen = chosenModifiers(groups, [23, 11, 21]);
    expect(modifierText(chosen)).toBe("Mild, Cheese, Sauce");
    expect(priceWithModifiers("150.00", chosen)).toBe("190.50");
  });
  it("tells lines apart by add-ons and trimmed note", () => {
    const cheese = chosenModifiers(groups, [21]);
    expect(customisationKey(cheese, " no ice ")).toBe(customisationKey(cheese, "no ice"));
    expect(customisationKey(cheese, null)).not.toBe(customisationKey([], null));
  });
  it("reads stored JSON as an object or as text, and survives rubbish", () => {
    const stored = [{ group: "Extras", name: "Cheese", price: "30.00" }];
    expect(readModifiers(stored)).toEqual(stored);
    expect(readModifiers(JSON.stringify(stored))).toEqual(stored);
    expect(readModifiers("{oops")).toEqual([]);
    expect(readModifiers(null)).toEqual([]);
  });
});
