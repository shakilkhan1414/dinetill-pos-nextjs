"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { tabular, TONES, ui, type Tone } from "@/theme/tokens";

export type StatTileProps = {
  label: string;
  value: ReactNode;
  caption?: ReactNode;
  icon?: ReactNode;
  tone?: Tone;
  href?: string;
};

/** One headline figure. With `href` the whole tile is a link. */
export default function StatTile({ label, value, caption, icon, tone = "neutral", href }: StatTileProps) {
  const body = (
    <>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, color: ui.muted }}>
        {icon ? (
          <Box aria-hidden sx={{ width: 28, height: 28, flexShrink: 0, borderRadius: "9px", display: "grid", placeItems: "center", color: TONES[tone].fg, bgcolor: TONES[tone].bg }}>
            {icon}
          </Box>
        ) : null}
        <Typography sx={{ fontSize: 13.5, fontWeight: 550, lineHeight: 1.3 }}>{label}</Typography>
      </Box>
      <Typography sx={{ mt: 1.25, fontSize: "clamp(1.15rem, 0.95rem + 2.6cqi, 1.65rem)", fontWeight: 700, letterSpacing: "-0.025em", lineHeight: 1.2, overflowWrap: "anywhere", ...tabular }}>
        {value}
      </Typography>
      {caption ? <Typography sx={{ mt: 0.5, fontSize: 13, color: ui.muted, lineHeight: 1.4 }}>{caption}</Typography> : null}
    </>
  );
  const sx = {
    containerType: "inline-size",
    display: "block",
    minWidth: 0,
    p: { xs: 1.75, sm: 2.25 },
    borderRadius: "14px",
    border: `1px solid ${ui.line}`,
    bgcolor: ui.surface,
    color: ui.text,
    textDecoration: "none",
  } as const;
  return href ? (
    <Box component={Link} href={href} sx={{ ...sx, transition: "border-color 150ms", "&:hover": { borderColor: ui.primary } }}>
      {body}
    </Box>
  ) : (
    <Box sx={sx}>{body}</Box>
  );
}

/** Tiles in as many columns as fit; two abreast on a phone. */
export function StatGrid({ children, min = 200 }: { children: ReactNode; min?: number }) {
  return (
    <Box sx={{ display: "grid", gap: { xs: 1.25, sm: 1.75 }, gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", sm: `repeat(auto-fit, minmax(${min}px, 1fr))` } }}>
      {children}
    </Box>
  );
}
