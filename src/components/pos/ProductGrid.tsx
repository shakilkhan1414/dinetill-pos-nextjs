"use client";

import { memo, useEffect, useRef, useState } from "react";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Typography from "@mui/material/Typography";
import { SearchX, Star, UtensilsCrossed } from "lucide-react";
import EmptyState from "@/components/ui/EmptyState";
import { foodLook } from "@/components/ui/food";
import { srOnly, tabular, TONES, ui } from "@/theme/tokens";
import { LOW_AT, priceRange, saleRange, stockLeft, type PosProduct } from "./product";

export type CategoryItem = { id: string; label: string; count: number };

/** One scrolling row of categories; the chosen one is brought into view. */
export function CategoryStrip({ items, selected, onSelect }: { items: CategoryItem[]; selected: string | null; onSelect: (id: string) => void }) {
  const current = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    current.current?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  }, [selected]);
  return (
    <Box
      role="group"
      aria-label="Categories"
      sx={{ display: "flex", gap: 0.75, overflowX: "auto", overscrollBehaviorX: "contain", px: { xs: 1.5, md: 2 }, py: 0.5, scrollPaddingInline: "24px", scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" } }}
    >
      {items.map((c) => {
        const on = c.id === selected;
        return (
          <ButtonBase
            key={c.id}
            ref={on ? current : undefined}
            aria-pressed={on}
            onClick={() => onSelect(c.id)}
            sx={{
              flexShrink: 0,
              gap: 1,
              px: 1.75,
              minHeight: 44,
              borderRadius: "12px",
              fontSize: 14.5,
              fontWeight: on ? 700 : 600,
              whiteSpace: "nowrap",
              border: `1px solid ${on ? ui.primary : ui.line}`,
              color: on ? ui.onPrimary : ui.text,
              bgcolor: on ? ui.primary : ui.surface,
              "&:hover": on ? {} : { bgcolor: ui.hover },
              "&:focus-visible": { outline: `2px solid ${ui.primary}`, outlineOffset: 2 },
            }}
          >
            {c.label}
            <Box component="span" aria-hidden sx={{ fontSize: 12.5, fontWeight: 600, opacity: 0.72, ...tabular }}>
              {c.count}
            </Box>
          </ButtonBase>
        );
      })}
    </Box>
  );
}

/** The photo, or an icon that suits the item. */
export function ProductImage({ src, name, category }: { src: string | null; name: string; category: string }) {
  const [failed, setFailed] = useState(false);
  const { Icon, tone } = foodLook(name, category);
  if (src && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- served by /media with long cache headers
      <img
        src={src}
        alt="" // decorative: the card is named by its text
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
      />
    );
  }
  return (
    <Box aria-hidden sx={{ width: "100%", height: "100%", display: "grid", placeItems: "center", bgcolor: TONES[tone].bg, color: TONES[tone].fg }}>
      <Icon size={36} strokeWidth={1.5} />
    </Box>
  );
}

const ProductCard = memo(function ProductCard({ product, inCart, photos, onPick }: { product: PosProduct; inCart: number; photos: boolean; onPick: (p: PosProduct) => void }) {
  const sale = saleRange(product);
  const left = stockLeft(product);
  const soldOut = left === 0;
  const sizes = product.variants.length;
  return (
    <ButtonBase
      onClick={() => onPick(product)}
      disabled={soldOut}
      sx={{
        position: "relative",
        display: "flex",
        flexDirection: "column",
        alignItems: "stretch",
        textAlign: "left",
        borderRadius: "14px",
        overflow: "hidden",
        bgcolor: ui.surface,
        border: `1px solid ${inCart ? ui.primary : ui.line}`,
        boxShadow: inCart ? `0 0 0 1px ${ui.primary}` : ui.shadowSm,
        transition: "border-color 140ms, box-shadow 140ms, transform 90ms",
        "@media (hover: hover)": { "&:hover": { borderColor: ui.primary, boxShadow: ui.shadowMd } },
        "&:active": { transform: "scale(0.985)" },
        "@media (prefers-reduced-motion: reduce)": { "&:active": { transform: "none" } },
        "&:focus-visible": { outline: `3px solid ${ui.primary}`, outlineOffset: 2 },
        "&.Mui-disabled": { opacity: 1 },
      }}
    >
      <Box sx={{ position: "relative", aspectRatio: photos ? "16 / 11" : "16 / 7.5", bgcolor: ui.sunken, ...(soldOut ? { filter: "grayscale(1)", opacity: 0.55 } : {}) }}>
        <ProductImage src={product.image} name={product.name} category={product.categoryName} />
        {product.isPopular ? (
          <Box aria-hidden sx={{ position: "absolute", top: 8, left: 8, width: 26, height: 26, borderRadius: "8px", display: "grid", placeItems: "center", bgcolor: ui.accent, color: ui.onAccent }}>
            <Star size={14} fill="currentColor" strokeWidth={0} />
          </Box>
        ) : null}
      </Box>
      {inCart ? (
        <Box sx={{ position: "absolute", top: 8, right: 8, minWidth: 28, height: 28, px: 0.75, borderRadius: "9px", display: "grid", placeItems: "center", fontSize: 14, fontWeight: 750, bgcolor: ui.primary, color: ui.onPrimary, ...tabular }}>
          <span>
            {inCart}
            <Box component="span" sx={srOnly}>
              {" "}
              in this order,{" "}
            </Box>
          </span>
        </Box>
      ) : null}
      <Box sx={{ px: 1.5, pt: 1, pb: 1.25, display: "flex", flexDirection: "column", gap: 0.25, flex: 1 }}>
        <Typography component="span" sx={{ fontWeight: 650, fontSize: 14.5, lineHeight: 1.3, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
          {product.name}
          {product.isPopular ? (
            <Box component="span" sx={srOnly}>
              , popular
            </Box>
          ) : null}
        </Typography>
        <Box sx={{ mt: "auto", display: "flex", flexWrap: "wrap", alignItems: "baseline", columnGap: 0.75 }}>
          {sale ? (
            <Box component="s" sx={{ color: ui.muted, fontSize: 13, ...tabular }}>
              {priceRange(product)}
            </Box>
          ) : null}
          <Typography component="span" sx={{ fontWeight: 700, fontSize: 14.5, color: sale ? ui.accentInk : ui.text, ...tabular }}>
            {sale ?? priceRange(product)}
          </Typography>
        </Box>
        <Typography component="span" sx={{ fontSize: 12.5, fontWeight: 550, color: soldOut ? ui.bad : left !== null && left <= LOW_AT ? ui.warn : ui.muted }}>
          {soldOut ? "Sold out" : left !== null && left <= LOW_AT ? `${left} left` : sizes > 1 ? `${sizes} sizes` : product.modifierGroups.length ? "Add-ons" : product.categoryName}
        </Typography>
      </Box>
    </ButtonBase>
  );
});

/** The menu as cards, in as many columns as fit the space next to the order. */
export default function ProductGrid({ products, inCart, query, onPick }: { products: PosProduct[]; inCart: Map<number, number>; query: string; onPick: (p: PosProduct) => void }) {
  if (products.length === 0) {
    return query ? (
      <EmptyState icon={<SearchX size={24} />} title={`Nothing matches “${query}”`} hint="Try another name or SKU, or clear the search." />
    ) : (
      <EmptyState icon={<UtensilsCrossed size={24} />} title="Nothing to sell here yet" hint="Available products of this category show up here." />
    );
  }
  // Shorter cards when there are no photos to show, so more of the menu fits.
  const photos = products.some((p) => p.image);
  return (
    <Box sx={{ display: "grid", gap: { xs: 1.25, md: 1.5 }, gridTemplateColumns: { xs: "repeat(auto-fill, minmax(148px, 1fr))", md: "repeat(auto-fill, minmax(168px, 1fr))" } }}>
      {products.map((p) => (
        <ProductCard key={p.id} product={p} photos={photos} inCart={inCart.get(p.id) ?? 0} onPick={onPick} />
      ))}
    </Box>
  );
}
