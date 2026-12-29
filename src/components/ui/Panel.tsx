import type { ReactNode } from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import type { SxProps, Theme } from "@mui/material/styles";
import { ui } from "@/theme/tokens";

/** Card with an optional heading row. */
export default function Panel({
  title,
  subtitle,
  action,
  children,
  flush,
  sx,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  /** No padding around the content (lists and tables that run edge to edge). */
  flush?: boolean;
  sx?: SxProps<Theme>;
}) {
  return (
    <Box
      component="section"
      sx={[
        { minWidth: 0, borderRadius: "16px", border: `1px solid ${ui.line}`, bgcolor: ui.surface, overflow: "hidden", display: "flex", flexDirection: "column" },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {title || action ? (
        <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 1.5, px: { xs: 2, sm: 2.5 }, pt: { xs: 2, sm: 2.25 }, pb: flush ? 1.75 : 0 }}>
          <Box sx={{ minWidth: 0 }}>
            {title ? (
              <Typography component="h2" sx={{ fontSize: 16.5, fontWeight: 700, letterSpacing: "-0.01em" }}>
                {title}
              </Typography>
            ) : null}
            {subtitle ? <Typography sx={{ fontSize: 13.5, color: ui.muted }}>{subtitle}</Typography> : null}
          </Box>
          {action}
        </Box>
      ) : null}
      <Box sx={{ flex: 1, minWidth: 0, ...(flush ? {} : { p: { xs: 2, sm: 2.5 } }) }}>{children}</Box>
    </Box>
  );
}
