"use client";

import { memo, type ReactNode } from "react";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Typography from "@mui/material/Typography";
import { motion } from "framer-motion";
import { Drumstick, Hamburger, IceCreamCone, LayoutGrid, Pizza, Popcorn, Salad, Sandwich, Star, type LucideIcon } from "lucide-react";
import { DrinkGlyph } from "@/components/brand/Logo";
import { brand } from "@/theme/theme";

export type RailItem = { id: string; label: string; count: number; kind: "all" | "popular" | "category" };

type Props = { items: RailItem[]; selected: string; onSelect: (id: string) => void };

/** Food icon by category name, first match wins ("Chicken Burgers" is a burger). */
const FOOD_ICONS: [RegExp, LucideIcon][] = [
  [/burger/i, Hamburger],
  [/pizza/i, Pizza],
  [/wrap|sandwich|\bsubs?\b|roll/i, Sandwich],
  [/chicken|wing/i, Drumstick],
  [/fries|side|snack|bite/i, Popcorn],
  [/salad|veg/i, Salad],
  [/dessert|ice cream|sweet/i, IceCreamCone],
];

function iconFor(item: RailItem, active: boolean): ReactNode {
  if (item.kind === "all") return <LayoutGrid size={18} />;
  if (item.kind === "popular") return <Star size={18} fill={active ? brand.saffron : "none"} />;
  if (/drink|beverage/i.test(item.label)) return <DrinkGlyph size={22} />;
  const Food = FOOD_ICONS.find(([re]) => re.test(item.label))?.[1];
  if (Food) {
    return (
      <Box
        component="span"
        aria-hidden
        sx={{ width: 22, height: 22, borderRadius: "7px", display: "grid", placeItems: "center", bgcolor: brand.red, color: brand.cream }}
      >
        <Food size={15} strokeWidth={2.2} />
      </Box>
    );
  }
  return (
    <Box
      component="span"
      aria-hidden
      sx={{
        width: 22,
        height: 22,
        borderRadius: "7px",
        display: "grid",
        placeItems: "center",
        fontSize: 12,
        fontWeight: 800,
        bgcolor: active ? "rgba(251,246,238,0.18)" : brand.creamDeep,
        color: active ? brand.cream : brand.redDark,
      }}
    >
      {item.label.trim().charAt(0).toUpperCase()}
    </Box>
  );
}

/** Left rail: All, Popular, then categories (with a food icon when the name is a known kind, else its first letter). */
function CategoryRail({ items, selected, onSelect }: Props) {
  return (
    <Box
      component="nav"
      aria-label="Categories"
      sx={{ display: "flex", flexDirection: "column", gap: 0.5, overflowY: "auto", p: 1, minHeight: 0 }}
    >
      {items.map((item) => {
        const active = item.id === selected;
        return (
          <ButtonBase
            key={item.id}
            onClick={() => onSelect(item.id)}
            aria-pressed={active}
            sx={{
              position: "relative",
              justifyContent: "flex-start",
              gap: 1.25,
              minHeight: 52,
              px: 1.5,
              borderRadius: "12px",
              textAlign: "left",
              color: active ? brand.cream : "text.primary",
              transition: "background-color 120ms",
              "&:hover": { bgcolor: active ? undefined : brand.cream },
              "&.Mui-focusVisible": { outline: `2px solid ${brand.saffron}`, outlineOffset: 1 },
            }}
          >
            {active ? (
              <Box
                component={motion.span}
                layoutId="rail-active"
                transition={{ type: "spring", stiffness: 520, damping: 40 }}
                sx={{
                  position: "absolute",
                  inset: 0,
                  borderRadius: "12px",
                  bgcolor: brand.charcoal,
                  backgroundImage: `linear-gradient(135deg, ${brand.red} 0%, ${brand.redDark} 100%)`,
                  boxShadow: "0 6px 16px rgba(142,44,30,0.28)",
                }}
              />
            ) : null}
            <Box component="span" sx={{ position: "relative", display: "grid", placeItems: "center", width: 24 }}>
              {iconFor(item, active)}
            </Box>
            <Typography
              component="span"
              sx={{ position: "relative", flex: 1, fontWeight: 700, fontSize: 14.5, lineHeight: 1.2 }}
              noWrap
            >
              {item.label}
            </Typography>
            <Typography
              component="span"
              sx={{
                position: "relative",
                fontSize: 12,
                fontWeight: 700,
                color: active ? "rgba(251,246,238,0.75)" : "text.secondary",
              }}
            >
              {item.count}
            </Typography>
          </ButtonBase>
        );
      })}
    </Box>
  );
}

export default memo(CategoryRail);
