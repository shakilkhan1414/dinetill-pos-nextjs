import type { ReactNode } from "react";
import Box from "@mui/material/Box";
import type { SxProps, Theme } from "@mui/material/styles";
import { TONES, type Tone } from "@/theme/tokens";

/** Small tinted status label. The text always says what the colour means. */
export default function Badge({ tone = "neutral", icon, children, sx }: { tone?: Tone; icon?: ReactNode; children: ReactNode; sx?: SxProps<Theme> }) {
  const { fg, bg } = TONES[tone];
  return (
    <Box
      component="span"
      sx={[
        {
          display: "inline-flex",
          alignItems: "center",
          gap: 0.5,
          px: 1,
          py: "3px",
          borderRadius: "7px",
          fontSize: 12.5,
          fontWeight: 650,
          lineHeight: 1.4,
          whiteSpace: "nowrap",
          color: fg,
          bgcolor: bg,
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {icon}
      {children}
    </Box>
  );
}
