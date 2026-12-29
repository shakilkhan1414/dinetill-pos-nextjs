import type { ReactNode } from "react";
import Box from "@mui/material/Box";
import { foodLook } from "@/components/ui/food";
import { TONES } from "@/theme/tokens";

/** A list row's picture and name; without a photo, an icon that suits the name. */
export default function Thumb({ src, name, category, children }: { src: string | null; name: string; category?: string; children: ReactNode }) {
  const { Icon, tone } = foodLook(name, category);
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, minWidth: 0 }}>
      <Box
        aria-hidden
        sx={{ width: 44, height: 44, flexShrink: 0, borderRadius: "11px", overflow: "hidden", display: "grid", placeItems: "center", bgcolor: TONES[tone].bg, color: TONES[tone].fg, "& img": { width: "100%", height: "100%", objectFit: "cover" } }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- served by /media with long cache headers */}
        {src ? <img src={src} alt="" width={44} height={44} loading="lazy" /> : <Icon size={21} strokeWidth={1.8} />}
      </Box>
      <Box sx={{ minWidth: 0 }}>{children}</Box>
    </Box>
  );
}
