"use client";

import Box from "@mui/material/Box";
import { motion, useReducedMotion, type Variants } from "framer-motion";
import {
  Award,
  BadgePercent,
  Banknote,
  Calculator,
  ClipboardList,
  CookingPot,
  HandCoins,
  type LucideIcon,
  PiggyBank,
  ReceiptText,
  ShoppingBasket,
  Tags,
  TrendingUp,
  Undo2,
  Users,
  Wallet,
} from "lucide-react";
import KpiCard, { type KpiTone } from "./KpiCard";

/** Icons are chosen by key so the server page passes only serialisable props. */
const ICONS = {
  sales: Banknote,
  orders: ReceiptText,
  pieces: CookingPot,
  net: Wallet,
  aov: Calculator,
  discounts: BadgePercent,
  refunds: Undo2,
  expenses: HandCoins,
  profit: PiggyBank,
  cost: TrendingUp,
  purchases: ShoppingBasket,
  bestItem: Award,
  bestCategory: Tags,
  employees: Users,
  openOrders: ClipboardList,
} satisfies Record<string, LucideIcon>;

export type KpiIcon = keyof typeof ICONS;

export type KpiItem = {
  key: string;
  icon: KpiIcon;
  label: string;
  value: string;
  caption?: string;
  tone?: KpiTone;
  emphasis?: boolean;
  /** Makes the whole card a link. */
  href?: string;
};

const container: Variants = { hidden: {}, show: { transition: { staggerChildren: 0.05 } } };
const item: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.32, ease: [0.2, 0.7, 0.2, 1] } },
};

/**
 * Responsive KPI grid with a staggered fade-in (skipped for reduced motion).
 * `columns` is the desktop column count; an `emphasis` card spans two columns
 * (also on phones for the 4-column sales grid), so 7 cards fill a clean grid.
 */
export default function KpiGrid({ items, columns = 4 }: { items: KpiItem[]; columns?: 3 | 4 }) {
  const reduce = useReducedMotion();
  return (
    <Box
      component={motion.div}
      variants={reduce ? undefined : container}
      initial={reduce ? false : "hidden"}
      animate="show"
      sx={{
        display: "grid",
        gap: 2,
        gridTemplateColumns: {
          xs: columns === 4 ? "repeat(2, minmax(0, 1fr))" : "1fr",
          sm: "repeat(2, minmax(0, 1fr))",
          md: `repeat(${columns}, minmax(0, 1fr))`,
        },
      }}
    >
      {items.map(({ key, icon, ...card }) => {
        const Icon = ICONS[icon];
        return (
          <Box
            key={key}
            component={motion.div}
            variants={reduce ? undefined : item}
            sx={{ minWidth: 0, gridColumn: card.emphasis ? { xs: columns === 4 ? "span 2" : "auto", sm: "span 2" } : undefined }}
          >
            <KpiCard icon={<Icon size={18} strokeWidth={2.1} />} {...card} />
          </Box>
        );
      })}
    </Box>
  );
}
