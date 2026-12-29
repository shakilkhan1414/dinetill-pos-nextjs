"use client";

import type { ReactNode } from "react";
import Box from "@mui/material/Box";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import { ArrowLeft, X } from "lucide-react";
import { ui } from "@/theme/tokens";

/** Title row of a side drawer: optional back, title, actions, close. */
export default function DrawerHeader({ id, title, subtitle, actions, onBack, onClose }: { id?: string; title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; onBack?: () => void; onClose: () => void }) {
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1, minHeight: 68, pl: onBack ? 1 : { xs: 2, sm: 2.5 }, pr: 1.25, py: 1.25, borderBottom: `1px solid ${ui.line}`, bgcolor: ui.surface, flexShrink: 0 }}>
      {onBack ? (
        <IconButton aria-label="Back" onClick={onBack}>
          <ArrowLeft size={20} />
        </IconButton>
      ) : null}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography id={id} component="h2" noWrap sx={{ fontSize: 18, fontWeight: 700, letterSpacing: "-0.015em", lineHeight: 1.3 }}>
          {title}
        </Typography>
        {subtitle ? (
          <Typography component="div" noWrap sx={{ fontSize: 13.5, color: ui.muted }}>
            {subtitle}
          </Typography>
        ) : null}
      </Box>
      {actions}
      <IconButton aria-label="Close" onClick={onClose}>
        <X size={20} />
      </IconButton>
    </Box>
  );
}
