import type { Metadata } from "next";
import LinkButton from "@/components/LinkButton";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import { ShieldX } from "lucide-react";
import Logo from "@/components/brand/Logo";
import { signOutAction } from "@/lib/auth/actions";

export const metadata: Metadata = { title: "Not allowed · Momobucks POS" };

export default function ForbiddenPage() {
  return (
    <Box
      component="main"
      sx={{
        minHeight: "100dvh",
        display: "grid",
        placeItems: "center",
        px: 2,
        backgroundImage: "radial-gradient(50rem 26rem at 50% -10%, rgba(232,163,61,0.2), transparent 70%)",
      }}
    >
      <Paper variant="outlined" sx={{ width: "100%", maxWidth: 460, p: { xs: 3, sm: 5 }, textAlign: "center" }}>
        <Box sx={{ display: "flex", justifyContent: "center", mb: 3 }}>
          <Logo size={34} />
        </Box>
        <Box
          sx={{
            width: 64,
            height: 64,
            mx: "auto",
            mb: 2,
            borderRadius: "20px",
            display: "grid",
            placeItems: "center",
            bgcolor: "rgba(178,58,40,0.1)",
            color: "primary.main",
          }}
        >
          <ShieldX size={30} />
        </Box>
        <Typography variant="overline" sx={{ color: "primary.main" }}>
          403 · Not allowed
        </Typography>
        <Typography variant="h4" component="h1" sx={{ fontSize: 28, mb: 1 }}>
          This page isn&apos;t on your menu
        </Typography>
        <Typography sx={{ color: "text.secondary", mb: 4 }}>
          Your account doesn&apos;t have permission to open it. Ask a manager if you think you need access.
        </Typography>
        <Box sx={{ display: "flex", gap: 1.5, justifyContent: "center", flexWrap: "wrap" }}>
          <LinkButton href="/" variant="contained">
            Take me back
          </LinkButton>
          <form action={signOutAction}>
            <Button type="submit" variant="outlined">
              Sign in as someone else
            </Button>
          </form>
        </Box>
      </Paper>
    </Box>
  );
}
