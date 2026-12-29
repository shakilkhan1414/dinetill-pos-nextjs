import type { ReactNode } from "react";
import NextLink from "next/link";
import Box from "@mui/material/Box";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import { brand } from "@/theme/theme";

export type KpiTone = "red" | "saffron" | "charcoal" | "green";

const TONES: Record<KpiTone, { bg: string; fg: string }> = {
  red: { bg: "#F8E4DF", fg: brand.red },
  saffron: { bg: "#FCEFD9", fg: "#9A6414" },
  charcoal: { bg: "#EFE9E4", fg: brand.charcoal },
  green: { bg: "#E3EFE6", fg: "#3C7049" },
};

/** One KPI tile: icon badge, label, big value, small caption. */
export default function KpiCard({
  icon,
  label,
  value,
  caption,
  tone = "red",
  emphasis = false,
  href,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  caption?: string;
  tone?: KpiTone;
  /** Headline card: Brand red wash. */
  emphasis?: boolean;
  /** Makes the whole card a link. */
  href?: string;
}) {
  const t = TONES[tone];
  return (
    <Paper
      variant="outlined"
      {...(href ? { component: NextLink, href } : {})}
      sx={{
        ...(href ? { textDecoration: "none", color: "inherit" } : {}),
        p: { xs: 1.75, sm: 2.25 },
        height: "100%",
        display: "flex",
        flexDirection: "column",
        gap: 1.5,
        position: "relative",
        overflow: "hidden",
        ...(emphasis
          ? { bgcolor: brand.red, borderColor: brand.red, color: "#FFFFFF" }
          : { transition: "border-color 160ms ease", "&:hover": { borderColor: "#DCCBB2" } }),
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.25 }}>
        <Box
          aria-hidden
          sx={{
            width: 34,
            height: 34,
            flexShrink: 0,
            borderRadius: "10px",
            display: "grid",
            placeItems: "center",
            bgcolor: emphasis ? "rgba(255,255,255,0.16)" : t.bg,
            color: emphasis ? "#FFFFFF" : t.fg,
          }}
        >
          {icon}
        </Box>
        <Typography
          variant="body2"
          sx={{ fontWeight: 600, color: emphasis ? "rgba(255,255,255,0.95)" : "text.secondary", lineHeight: 1.25 }}
        >
          {label}
        </Typography>
      </Box>
      <Typography
        sx={{
          fontFamily: "var(--font-display), Georgia, serif",
          fontWeight: 600,
          fontSize: { xs: 21, sm: 24, md: 27 },
          lineHeight: 1.1,
          fontVariantNumeric: "tabular-nums",
          overflowWrap: "anywhere",
        }}
      >
        {value}
      </Typography>
      {caption ? (
        <Typography
          variant="caption"
          sx={{ color: emphasis ? "rgba(255,255,255,0.95)" : "text.secondary", mt: "auto", lineHeight: 1.35 }}
        >
          {caption}
        </Typography>
      ) : null}
    </Paper>
  );
}
