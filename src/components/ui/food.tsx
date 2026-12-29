import { Beef, CakeSlice, Coffee, Cookie, CupSoda, Drumstick, Egg, Fish, GlassWater, Hamburger, IceCreamBowl, type LucideIcon, Pizza, Popcorn, Salad, Sandwich, Soup, UtensilsCrossed } from "lucide-react";
import type { Tone } from "@/theme/tokens";

/** First match wins, so the more specific words come first ("chicken burger" is a burger). */
const RULES: [RegExp, LucideIcon, Tone][] = [
  [/burger|patty/, Hamburger, "accent"],
  [/pizza/, Pizza, "bad"],
  [/wrap|sandwich|shawarma|roll|taco|sub\b/, Sandwich, "good"],
  [/fries|wedges|sides|onion ring|chips/, Popcorn, "warn"],
  [/ice cream|sundae|milkshake|shake|frozen/, IceCreamBowl, "info"],
  [/brownie|cake|dessert|pastry|pie\b/, CakeSlice, "accent"],
  [/cookie|biscuit/, Cookie, "accent"],
  [/coffee|tea\b|latte|cappuccino/, Coffee, "warn"],
  [/water/, GlassWater, "info"],
  [/coke|sprite|soda|cola|juice|lemon|drink|beverage|fanta|pepsi/, CupSoda, "info"],
  [/fish|prawn|shrimp|seafood/, Fish, "info"],
  [/chicken|wing|nugget|strip|bites|mozzarella/, Drumstick, "warn"],
  [/beef|steak|mutton|kebab/, Beef, "bad"],
  [/salad|vegetable/, Salad, "good"],
  [/soup|noodle|ramen|curry|rice|biryani/, Soup, "accent"],
  [/egg|omelet/, Egg, "warn"],
];

/** An icon and tint for a menu item without a photo, picked from its name, else its category's. */
export function foodLook(name: string, category = ""): { Icon: LucideIcon; tone: Tone } {
  for (const text of [name, category]) {
    const hit = RULES.find(([re]) => re.test(text.toLowerCase()));
    if (hit) return { Icon: hit[1], tone: hit[2] };
  }
  return { Icon: UtensilsCrossed, tone: "neutral" };
}
