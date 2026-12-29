import type { Metadata } from "next";
import Typography from "@mui/material/Typography";
import LinkButton from "@/components/LinkButton";
import CenteredCard from "@/components/ui/CenteredCard";
import { ui } from "@/theme/tokens";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <CenteredCard>
      <Typography component="h1" sx={{ fontSize: 24, fontWeight: 700, letterSpacing: "-0.02em" }}>
        This page doesn&apos;t exist
      </Typography>
      <Typography sx={{ color: ui.muted, mt: 1, mb: 3 }}>The link may be old, or what it pointed to was deleted.</Typography>
      <LinkButton href="/" variant="contained">
        Go to my home page
      </LinkButton>
    </CenteredCard>
  );
}
