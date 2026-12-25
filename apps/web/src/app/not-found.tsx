import LinkButton from "@/components/LinkButton";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { MomoGlyph } from "@/components/brand/Logo";

export default function NotFound() {
  return (
    <Box component="main" sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", px: 2, textAlign: "center" }}>
      <Box sx={{ maxWidth: 420 }}>
        <Box sx={{ display: "flex", justifyContent: "center", mb: 3 }}>
          <MomoGlyph size={72} />
        </Box>
        <Typography variant="overline" sx={{ color: "primary.main" }}>
          404
        </Typography>
        <Typography variant="h4" component="h1" sx={{ fontSize: 28, mb: 1 }}>
          Nothing in this steamer
        </Typography>
        <Typography sx={{ color: "text.secondary", mb: 3 }}>
          This page doesn&apos;t exist yet. Some back-office sections are still being built.
        </Typography>
        <LinkButton href="/" variant="contained">
          Take me back
        </LinkButton>
      </Box>
    </Box>
  );
}
