"use client";

import type { ReactNode } from "react";
import ButtonBase from "@mui/material/ButtonBase";
import Box from "@mui/material/Box";
import type { SxProps, Theme } from "@mui/material/styles";
import { ui } from "@/theme/tokens";

export type SegmentOption<T extends string> = { value: T; label: ReactNode; icon?: ReactNode; ariaLabel?: string };

/** One-of-a-few choice shown side by side (order type, chart period, theme). */
export default function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  disabled,
  fullWidth,
  sx,
}: {
  value: T | null;
  options: readonly SegmentOption<T>[];
  onChange: (value: T) => void;
  ariaLabel: string;
  disabled?: boolean;
  fullWidth?: boolean;
  sx?: SxProps<Theme>;
}) {
  return (
    <Box
      role="group"
      aria-label={ariaLabel}
      sx={[
        { display: fullWidth ? "grid" : "inline-grid", gridAutoFlow: "column", gridAutoColumns: "1fr", gap: "3px", p: "3px", borderRadius: "11px", bgcolor: ui.sunken },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <ButtonBase
            key={o.value}
            aria-pressed={on}
            aria-label={o.ariaLabel}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            sx={{
              gap: 0.75,
              px: 1.5,
              minHeight: 36,
              "@media (pointer: coarse)": { minHeight: 44 },
              borderRadius: "9px",
              fontSize: 14,
              fontWeight: 600,
              whiteSpace: "nowrap",
              color: on ? ui.text : ui.muted,
              bgcolor: on ? ui.surface : "transparent",
              boxShadow: on ? ui.shadowSm : "none",
              outline: on ? `1px solid ${ui.line}` : "none",
              "&:hover": { color: ui.text },
              "&:focus-visible": { outline: `2px solid ${ui.primary}`, outlineOffset: 1 },
              "&.Mui-disabled": { opacity: 0.55 },
              "& svg": { color: on ? ui.primary : "inherit" },
            }}
          >
            {o.icon}
            {o.label}
          </ButtonBase>
        );
      })}
    </Box>
  );
}
