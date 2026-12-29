import type { ReactNode } from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";

export type PageHeaderProps = {
  /** Small label above the title (e.g. "Catalog"). */
  overline?: string;
  title: string;
  description?: ReactNode;
  /** Right-aligned actions (buttons); wraps under the title on small screens. */
  actions?: ReactNode;
};

/** Standard admin page heading. Server- and client-safe (no hooks). */
export default function PageHeader({ overline, title, description, actions }: PageHeaderProps) {
  return (
    <Box
      sx={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: { xs: "flex-start", sm: "flex-end" },
        justifyContent: "space-between",
        gap: 2,
        mb: { xs: 2, md: 2.5 },
      }}
    >
      <Box sx={{ minWidth: 0 }}>
        {overline ? (
          <Typography variant="overline" sx={{ color: "primary.main" }}>
            {overline}
          </Typography>
        ) : null}
        <Typography variant="h3" component="h1" sx={{ fontSize: { xs: 30, md: 38 } }}>
          {title}
        </Typography>
        {description ? (
          <Typography sx={{ color: "text.secondary", mt: 0.75, maxWidth: 640 }}>{description}</Typography>
        ) : null}
      </Box>
      {actions ? <Box sx={{ display: "flex", gap: 1.5, flexWrap: "wrap" }}>{actions}</Box> : null}
    </Box>
  );
}
