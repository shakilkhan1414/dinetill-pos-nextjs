"use client";

import { useState } from "react";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Dialog from "@mui/material/Dialog";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import { motion } from "framer-motion";
import { X } from "lucide-react";
import type { MenuVariant } from "@/server/pos/menu";
import { brand } from "@/theme/theme";
import { taka } from "./cart-store";
import type { PosProduct } from "./ProductGrid";

type Props = {
  product: PosProduct | null;
  onClose: () => void;
  onChoose: (product: PosProduct, variant: MenuVariant) => void;
};

/** Size picker for multi-variant products: one big tap target per variant ("5 pcs ৳100"). */
export default function VariantPicker({ product: incoming, onClose, onChoose }: Props) {
  // Keep the last product rendered while the dialog animates out.
  const [product, setProduct] = useState(incoming);
  if (incoming && incoming !== product) setProduct(incoming);
  return (
    <Dialog
      open={incoming !== null}
      onClose={onClose}
      maxWidth="sm"
      fullWidth
      aria-labelledby="variant-picker-title"
      slotProps={{ paper: { sx: { borderRadius: "22px", overflowX: "hidden", overflowY: "auto" } } }}
    >
      {product ? (
        <>
          <Box
            sx={{
              px: 3,
              pt: 2.5,
              pb: 2,
              display: "flex",
              alignItems: "flex-start",
              gap: 2,
              bgcolor: brand.charcoal,
              color: brand.cream,
              backgroundImage: "radial-gradient(24rem 8rem at 0% 0%, rgba(178,58,40,0.55), transparent 70%)",
            }}
          >
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="overline" sx={{ color: brand.saffron, lineHeight: 1.6 }}>
                Choose a size
              </Typography>
              <Typography id="variant-picker-title" variant="h5" component="h2" sx={{ fontSize: 26, lineHeight: 1.15 }}>
                {product.name}
              </Typography>
              {product.prepNote ? (
                <Typography variant="body2" sx={{ mt: 0.5, color: "rgba(251,246,238,0.72)" }}>
                  {product.prepNote}
                </Typography>
              ) : null}
            </Box>
            <IconButton aria-label="Close" onClick={onClose} sx={{ color: brand.cream, mt: -0.5, mr: -1 }}>
              <X size={22} />
            </IconButton>
          </Box>
          <Box
            sx={{
              p: 2.5,
              display: "grid",
              gap: 1.5,
              gridTemplateColumns: `repeat(${Math.min(product.variants.length, 3)}, minmax(0, 1fr))`,
            }}
          >
            {product.variants.map((v, i) => (
              <ButtonBase
                key={v.id}
                component={motion.button}
                nativeButton
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.03, duration: 0.16 }}
                whileTap={{ scale: 0.95 }}
                autoFocus={i === 0}
                onClick={() => onChoose(product, v)}
                sx={{
                  flexDirection: "column",
                  gap: 0.5,
                  minHeight: 104,
                  px: 1.5,
                  borderRadius: "16px",
                  border: 2,
                  borderColor: "divider",
                  bgcolor: brand.cream,
                  transition: "border-color 120ms, background-color 120ms",
                  "&:hover": { borderColor: "primary.main", bgcolor: "#fff" },
                  "&.Mui-focusVisible": { borderColor: "primary.main", bgcolor: "#fff" },
                }}
              >
                <Typography sx={{ fontWeight: 800, fontSize: 20, lineHeight: 1.1 }}>{v.name}</Typography>
                <Typography
                  sx={{ fontWeight: 800, fontSize: 18, color: "primary.main", fontVariantNumeric: "tabular-nums" }}
                >
                  {v.salePrice ? (
                    <Box component="s" sx={{ color: "text.secondary", fontWeight: 600, fontSize: 15, mr: 0.75 }}>
                      {taka(v.price)}
                    </Box>
                  ) : null}
                  {taka(v.salePrice ?? v.price)}
                </Typography>
              </ButtonBase>
            ))}
          </Box>
        </>
      ) : null}
    </Dialog>
  );
}
