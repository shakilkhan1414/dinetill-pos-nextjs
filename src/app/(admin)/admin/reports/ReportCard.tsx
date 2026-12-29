"use client";

import Link from "next/link";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { ArrowRight } from "lucide-react";
import { ui } from "@/theme/tokens";

/** One report in the list; the whole card is the link. */
export default function ReportCard({ href, title, description }: { href: string; title: string; description: string }) {
  return (
    <Box
      component={Link}
      href={href}
      sx={{
        display: "flex",
        gap: 1.5,
        justifyContent: "space-between",
        p: 2,
        borderRadius: "14px",
        border: `1px solid ${ui.line}`,
        bgcolor: ui.surface,
        color: ui.text,
        textDecoration: "none",
        transition: "border-color 150ms",
        "& svg": { flexShrink: 0, mt: 0.25, color: ui.muted },
        "&:hover": { borderColor: ui.primary, "& svg": { color: ui.primary } },
      }}
    >
      <Box sx={{ minWidth: 0 }}>
        <Typography component="h3" sx={{ fontWeight: 650, fontSize: 15.5 }}>
          {title}
        </Typography>
        <Typography sx={{ mt: 0.25, fontSize: 14, color: ui.muted }}>{description}</Typography>
      </Box>
      <ArrowRight size={18} aria-hidden />
    </Box>
  );
}
