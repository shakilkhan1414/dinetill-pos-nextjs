"use client";

import { useEffect } from "react";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import CenteredCard from "@/components/ui/CenteredCard";
import { ui } from "@/theme/tokens";

/** Shown when a page fails to load (database down, unexpected error). */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <CenteredCard>
      <Typography component="h1" sx={{ fontSize: 24, fontWeight: 700, letterSpacing: "-0.02em" }}>
        This page couldn&apos;t load
      </Typography>
      <Typography sx={{ color: ui.muted, mt: 1, mb: 3 }}>
        Nothing you saved is lost. Try again; if it keeps happening, check that the database is running.
        {error.digest ? ` Error code: ${error.digest}` : null}
      </Typography>
      <Button variant="contained" onClick={reset}>
        Try again
      </Button>
    </CenteredCard>
  );
}
