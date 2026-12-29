import type { Metadata } from "next";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import { ShieldX } from "lucide-react";
import LinkButton from "@/components/LinkButton";
import CenteredCard from "@/components/ui/CenteredCard";
import { signOutAction } from "@/lib/auth/actions";
import { ui } from "@/theme/tokens";

export const metadata: Metadata = { title: "No access" };

export default function ForbiddenPage() {
  return (
    <CenteredCard>
      <Box aria-hidden sx={{ width: 52, height: 52, mb: 2, borderRadius: "16px", display: "grid", placeItems: "center", bgcolor: ui.badSoft, color: ui.bad }}>
        <ShieldX size={26} />
      </Box>
      <Typography component="h1" sx={{ fontSize: 24, fontWeight: 700, letterSpacing: "-0.02em" }}>
        You don&apos;t have access to this page
      </Typography>
      <Typography sx={{ color: ui.muted, mt: 1, mb: 3 }}>Your role doesn&apos;t include it. If you need it for your work, ask the owner to change your role.</Typography>
      <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
        <LinkButton href="/" variant="contained">
          Go to my home page
        </LinkButton>
        <form action={signOutAction}>
          <Button type="submit" variant="outlined">
            Sign in as someone else
          </Button>
        </form>
      </Box>
    </CenteredCard>
  );
}
