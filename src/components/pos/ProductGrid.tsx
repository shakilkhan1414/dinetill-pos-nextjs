"use client";

import { memo, useState, type KeyboardEvent, type RefObject } from "react";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import InputBase from "@mui/material/InputBase";
import Typography from "@mui/material/Typography";
import { motion } from "framer-motion";
import { Search, SearchX, Star, X } from "lucide-react";
import { AppMark } from "@/components/brand/Logo";
import type { MenuProduct } from "@/server/pos/menu";
import { brand } from "@/theme/theme";
import { taka } from "./cart-store";

export type PosProduct = MenuProduct & { categoryId: number; categoryName: string; countsPieces: boolean };

/** "৳100" or "৳100 – ৳180". */
export function priceRange(p: MenuProduct): string {
  const prices = p.variants.map((v) => Number(v.price));
  const lo = p.variants[prices.indexOf(Math.min(...prices))].price;
  const hi = p.variants[prices.indexOf(Math.max(...prices))].price;
  return lo === hi ? taka(lo) : `${taka(lo)} – ${taka(hi)}`;
}

/** The range after campaign discounts, or null when no size is discounted. */
export function saleRange(p: MenuProduct): string | null {
  if (!p.variants.some((v) => v.salePrice)) return null;
  return priceRange({ ...p, variants: p.variants.map((v) => ({ ...v, price: v.salePrice ?? v.price })) });
}

function ProductImage({ src }: { src: string | null }) {
  const [failed, setFailed] = useState(false);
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
    <Box
      sx={{
        width: "100%",
        height: "100%",
        display: "grid",
        placeItems: "center",
        background: `radial-gradient(circle at 30% 20%, #fff 0%, ${brand.creamDeep} 75%)`,
      }}
    >
      <Box sx={{ opacity: 0.9, transform: "rotate(-6deg)" }}>
        <AppMark size={44} />
      </Box>
    </Box>
  );
}

/** Read by screen readers, not shown. */
const SR_ONLY = { position: "absolute", width: 1, height: 1, p: 0, m: "-1px", overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0 } as const;

const ProductCard = memo(function ProductCard({ product, onPick }: { product: PosProduct; onPick: (p: PosProduct) => void }) {
  const multi = product.variants.length > 1;
  const sale = saleRange(product);
  return (
    <ButtonBase
      component={motion.button}
      nativeButton
      whileTap={{ scale: 0.96 }}
      transition={{ type: "spring", stiffness: 700, damping: 30 }}
      onClick={() => onPick(product)}
      sx={{
        display: "flex",
        flexDirection: "column",
        alignItems: "stretch",
        textAlign: "left",
        borderRadius: "16px",
        overflow: "hidden",
        bgcolor: "#fff",
        border: 1,
        borderColor: "divider",
        boxShadow: "0 1px 2px rgba(43,37,35,0.06)",
        transition: "box-shadow 160ms, border-color 160ms, transform 160ms",
        "@media (hover: hover)": {
          "&:hover": { boxShadow: "0 10px 24px rgba(43,37,35,0.10)", borderColor: "rgba(178,58,40,0.35)" },
        },
        "&.Mui-focusVisible": { outline: `3px solid ${brand.saffron}`, outlineOffset: 2 },
      }}
    >
      <Box sx={{ position: "relative", aspectRatio: "4 / 3", bgcolor: brand.creamDeep }}>
        <ProductImage src={product.image} />
        {product.isPopular ? (
          <Box
            aria-hidden
            sx={{
              position: "absolute",
              top: 8,
              left: 8,
              display: "flex",
              alignItems: "center",
              gap: 0.5,
              px: 0.9,
              py: 0.35,
              borderRadius: 99,
              fontSize: 11.5,
              fontWeight: 800,
              letterSpacing: 0.3,
              bgcolor: brand.saffron,
              color: brand.charcoal,
              boxShadow: "0 2px 6px rgba(0,0,0,0.15)",
            }}
          >
            <Star size={12} fill={brand.charcoal} strokeWidth={0} /> Popular
          </Box>
        ) : null}
        {multi ? (
          <Box
            aria-hidden
            sx={{
              position: "absolute",
              bottom: 8,
              right: 8,
              px: 0.9,
              py: 0.3,
              borderRadius: 99,
              fontSize: 11.5,
              fontWeight: 700,
              bgcolor: "rgba(43,37,35,0.78)",
              color: brand.cream,
              backdropFilter: "blur(4px)",
            }}
          >
            {product.variants.length} sizes
          </Box>
        ) : null}
      </Box>
      <Box sx={{ px: 1.5, pt: 1.1, pb: 1.3, display: "flex", flexDirection: "column", gap: 0.4, flex: 1 }}>
        <Typography
          sx={{
            fontWeight: 700,
            fontSize: 15,
            lineHeight: 1.25,
            display: "-webkit-box",
            WebkitLineClamp: 2,
            WebkitBoxOrient: "vertical",
            overflow: "hidden",
            minHeight: "2.5em",
          }}
        >
          {product.name}
        </Typography>
        <Typography sx={{ fontWeight: 800, fontSize: 15, color: "primary.main", fontVariantNumeric: "tabular-nums" }}>
          {sale ? (
            <>
              <Box component="s" sx={{ color: "text.secondary", fontWeight: 600, mr: 0.75 }}>
                {priceRange(product)}
              </Box>
              {sale}
            </>
          ) : (
            priceRange(product)
          )}
          {/* Named by its content: name, price, then the (visually badge-only) extras for screen readers. */}
          <Box component="span" sx={SR_ONLY}>
            {multi ? `, ${product.variants.length} sizes` : ""}
            {product.isPopular ? ", popular" : ""}
          </Box>
        </Typography>
      </Box>
    </ButtonBase>
  );
});

type Props = {
  products: PosProduct[];
  heading: string;
  query: string;
  onQuery: (q: string) => void;
  onPick: (p: PosProduct) => void;
  searchRef: RefObject<HTMLInputElement | null>;
};

/** Centre panel: search (`/` focuses it, Enter picks the first match) and the product cards. */
export default function ProductGrid({ products, heading, query, onQuery, onPick, searchRef }: Props) {
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && products.length > 0) {
      e.preventDefault();
      onPick(products[0]);
    } else if (e.key === "Escape" && query) {
      e.preventDefault();
      onQuery("");
    }
  };
  return (
    <Box sx={{ display: "flex", flexDirection: "column", minHeight: 0, flex: 1 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 2, px: 2, pt: 2, pb: 1.5 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="h5" component="h2" sx={{ fontSize: 24, lineHeight: 1.1 }} noWrap>
            {heading}
          </Typography>
          <Typography variant="body2" sx={{ color: "text.secondary", fontWeight: 600 }}>
            {products.length} {products.length === 1 ? "item" : "items"}
          </Typography>
        </Box>
        <Box sx={{ flex: 1 }} />
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: 1,
            pl: 1.75,
            pr: 1,
            height: 48,
            width: { xs: "100%", md: 340 },
            borderRadius: "14px",
            border: 1,
            borderColor: "divider",
            bgcolor: "#fff",
            transition: "border-color 120ms, box-shadow 120ms",
            "&:focus-within": { borderColor: "primary.main", boxShadow: "0 0 0 3px rgba(178,58,40,0.14)" },
          }}
        >
          <Search size={18} color={brand.muted} />
          <InputBase
            inputRef={searchRef}
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search the menu"
            inputProps={{ "aria-label": "Search the menu", enterKeyHint: "search" }}
            sx={{ flex: 1, fontSize: 15 }}
          />
          {query ? (
            <ButtonBase
              aria-label="Clear search"
              onClick={() => onQuery("")}
              sx={{ width: 44, height: 44, mr: -0.5, borderRadius: "10px", color: "text.secondary" }}
            >
              <X size={18} />
            </ButtonBase>
          ) : (
            <Box
              component="kbd"
              sx={{
                fontFamily: "inherit",
                fontSize: 12,
                fontWeight: 700,
                color: "text.secondary",
                px: 0.9,
                py: 0.2,
                mr: 0.5,
                borderRadius: "6px",
                border: 1,
                borderColor: "divider",
                bgcolor: brand.cream,
              }}
            >
              /
            </Box>
          )}
        </Box>
      </Box>

      <Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: 2, pb: 2 }}>
        {products.length === 0 ? (
          <Box sx={{ height: "100%", display: "grid", placeItems: "center", textAlign: "center", color: "text.secondary" }}>
            <Box>
              <Box
                sx={{
                  width: 64,
                  height: 64,
                  mx: "auto",
                  mb: 1.5,
                  borderRadius: "20px",
                  display: "grid",
                  placeItems: "center",
                  bgcolor: brand.creamDeep,
                  color: "primary.main",
                }}
              >
                <SearchX size={26} />
              </Box>
              <Typography sx={{ fontWeight: 700, color: "text.primary" }}>
                {query ? `Nothing matches “${query}”` : "Nothing to sell here yet"}
              </Typography>
              <Typography variant="body2">
                {query ? "Try another name or clear the search." : "Available products will show up here."}
              </Typography>
            </Box>
          </Box>
        ) : (
          <Box
            sx={{
              display: "grid",
              gap: 1.5,
              gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", sm: "repeat(3, minmax(0, 1fr))" },
            }}
          >
            {products.map((p) => (
              <ProductCard key={p.id} product={p} onPick={onPick} />
            ))}
          </Box>
        )}
      </Box>
    </Box>
  );
}
