"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { ArrowLeft } from "lucide-react";
import { ui } from "@/theme/tokens";

export type PageHeaderProps = {
  title: string;
  description?: ReactNode;
  /** Page this one belongs to: shown as a link above the title. */
  back?: { href: string; label: string };
  /** Buttons on the right; under the title on phones. */
  actions?: ReactNode;
};

/** Standard back-office page heading. */
export default function PageHeader({ title, description, back, actions }: PageHeaderProps) {
  return (
    <Box sx={{ mb: { xs: 2, sm: 2.5 } }}>
      {back ? (
        <Box
          component={Link}
          href={back.href}
          sx={{ display: "inline-flex", alignItems: "center", gap: 0.75, minHeight: 32, mb: 0.5, fontSize: 14, fontWeight: 600, color: ui.muted, textDecoration: "none", "&:hover": { color: ui.primary } }}
        >
          <ArrowLeft size={16} aria-hidden />
          {back.label}
        </Box>
      ) : null}
      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 1.5 }}>
        <Box sx={{ minWidth: 0, flex: "1 1 280px" }}>
          <Typography component="h1" sx={{ fontSize: "clamp(1.4rem, 1.2rem + 0.8vw, 1.8rem)", fontWeight: 700, letterSpacing: "-0.025em", lineHeight: 1.2 }}>
            {title}
          </Typography>
          {description ? <Typography sx={{ color: ui.muted, mt: 0.5, maxWidth: 680, fontSize: 14.5 }}>{description}</Typography> : null}
        </Box>
        {actions ? <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>{actions}</Box> : null}
      </Box>
    </Box>
  );
}
