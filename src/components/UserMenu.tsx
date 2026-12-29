import { canChangeOwnPassword } from "@/lib/rbac/check";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Typography from "@mui/material/Typography";
import { KeyRound, LogOut } from "lucide-react";
import { signOutAction } from "@/lib/auth/actions";
import { roleLabel } from "@/lib/rbac/role-label";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] ?? "?").slice(0, 2)).toUpperCase();
}

/** Top-bar identity: avatar, name, role chip, change-password link, sign-out (server action form). */
export default function UserMenu({ name, role, tone = "dark" }: { name: string; role: string; tone?: "dark" | "light" }) {
  const light = tone === "light";
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: { xs: 1, sm: 1.5 } }}>
      <Box
        aria-hidden
        sx={{
          width: 36,
          height: 36,
          borderRadius: "50%",
          display: "grid",
          placeItems: "center",
          fontSize: 13,
          fontWeight: 800,
          bgcolor: "secondary.main",
          color: "text.primary",
        }}
      >
        {initials(name)}
      </Box>
      <Box sx={{ display: { xs: "none", sm: "block" }, lineHeight: 1.15 }}>
        <Typography sx={{ fontWeight: 700, fontSize: 14, color: light ? "#FBF6EE" : "text.primary" }}>{name}</Typography>
      </Box>
      <Chip
        label={roleLabel(role)}
        size="small"
        sx={{
          bgcolor: light ? "rgba(251,246,238,0.14)" : "rgba(178,58,40,0.1)",
          color: light ? "#FBF6EE" : "primary.dark",
        }}
      />
      {canChangeOwnPassword(role) ? (
      <Button
        href="/change-password"
        aria-label="Change password"
        title="Change password"
        size="small"
        variant="text"
        sx={{ color: light ? "#FBF6EE" : undefined, minWidth: 0, px: 1 }}
      >
        <KeyRound size={16} />
      </Button>
      ) : null}
      <form action={signOutAction}>
        <Button
          type="submit"
          aria-label="Sign out"
          size="small"
          variant={light ? "text" : "outlined"}
          startIcon={<LogOut size={16} />}
          sx={{ color: light ? "#FBF6EE" : undefined, minWidth: 0, whiteSpace: "nowrap" }}
        >
          <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>
            Sign out
          </Box>
        </Button>
      </form>
    </Box>
  );
}
