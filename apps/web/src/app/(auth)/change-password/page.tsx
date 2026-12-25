import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Paper from "@mui/material/Paper";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import { signOutAction } from "@/lib/auth/actions";
import { prisma } from "@/lib/db";
import { canChangeOwnPassword } from "@/lib/rbac/check";
import { currentUser } from "@/lib/rbac/page";
import { CHANGE_PASSWORD_PATH, postLoginRedirect } from "@/lib/rbac/routes";
import { passwordMinLength } from "@/server/employees/employees";
import { effectiveMinLength } from "@/server/employees/passwords";
import ChangePasswordForm from "./ChangePasswordForm";

export const metadata: Metadata = { title: "Change password · Momobucks POS" };

/**
 * Open to any signed-in user (no permission): accounts with a temporary
 * password are sent here by every page guard until they change it.
 */
async function ChangePasswordCard() {
  const user = await currentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(CHANGE_PASSWORD_PATH)}`);
  if (!canChangeOwnPassword(user.role)) redirect(postLoginRedirect({ ...user, mustChangePassword: false }));
  const minLength = effectiveMinLength(await passwordMinLength(prisma, user.branchId));
  const home = postLoginRedirect({ ...user, mustChangePassword: false });
  return (
    <>
      <Typography variant="h4" component="h1" sx={{ fontSize: 28, mb: 0.75 }}>
        Change password
      </Typography>
      <Typography sx={{ color: "text.secondary", mb: 3 }}>
        Signed in as <strong>{user.username}</strong>. You will be signed out everywhere and asked to sign in with the new
        password.
      </Typography>
      {user.mustChangePassword ? (
        <Alert severity="warning" sx={{ mb: 2.5 }}>
          Your password is temporary. Choose a new one to continue.
        </Alert>
      ) : null}
      <ChangePasswordForm minLength={minLength} />
      <Box sx={{ display: "flex", justifyContent: "space-between", mt: 2.5 }}>
        {user.mustChangePassword ? <span /> : <Button href={home}>Back</Button>}
        <form action={signOutAction}>
          <Button type="submit" color="inherit">
            Sign out
          </Button>
        </form>
      </Box>
    </>
  );
}

export default function ChangePasswordPage() {
  return (
    <Box component="main" sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", px: 2, py: 6, bgcolor: "background.default" }}>
      <Paper variant="outlined" sx={{ width: "100%", maxWidth: 440, p: { xs: 3, sm: 4.5 }, borderRadius: "14px" }}>
        <Suspense fallback={<Skeleton variant="rounded" height={360} />}>
          <ChangePasswordCard />
        </Suspense>
      </Paper>
    </Box>
  );
}
