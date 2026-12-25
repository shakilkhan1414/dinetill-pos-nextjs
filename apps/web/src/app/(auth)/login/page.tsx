import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { brand } from "@/theme/theme";
import { currentUser } from "@/lib/rbac/page";
import { postLoginRedirect } from "@/lib/rbac/routes";
import LoginForm, { LoginCardFrame } from "./LoginForm";

export const metadata: Metadata = { title: "Sign in · Momobucks POS" };

// Faint scattered-dumpling texture for the cream backdrop.
const pattern = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' width='120' height='120' viewBox='0 0 120 120'><g fill='none' stroke='${brand.red}' stroke-opacity='0.07' stroke-width='2' stroke-linecap='round'><path d='M14 40c0-8 6-13 14-13s14 5 14 13c0 3-5 5-14 5s-14-2-14-5z'/><path d='M28 28c-3 3-5 7-6 12M28 28c3 3 5 7 6 12'/><path d='M74 98c0-8 6-13 14-13s14 5 14 13c0 3-5 5-14 5s-14-2-14-5z'/><path d='M88 86c-3 3-5 7-6 12M88 86c3 3 5 7 6 12'/></g></svg>`,
)}")`;

/** Already signed in → straight to the role home instead of showing the form. */
async function SignedInRedirect() {
  const user = await currentUser();
  if (user) redirect(postLoginRedirect(user));
  return null;
}

export default function LoginPage() {
  return (
    <Box
      component="main"
      sx={{
        minHeight: "100dvh",
        display: "grid",
        placeItems: "center",
        px: 2,
        py: 6,
        bgcolor: "background.default",
        backgroundImage: `radial-gradient(60rem 30rem at 50% -10%, rgba(232,163,61,0.22), transparent 70%), radial-gradient(40rem 24rem at 100% 110%, rgba(178,58,40,0.10), transparent 70%), ${pattern}`,
      }}
    >
      <Suspense fallback={null}>
        <SignedInRedirect />
      </Suspense>
      <Box sx={{ width: "100%", maxWidth: 420 }}>
        <Suspense fallback={<LoginCardFrame />}>
          <LoginForm />
        </Suspense>
        <Typography
          variant="caption"
          component="p"
          sx={{ mt: 3, textAlign: "center", color: "text.secondary", letterSpacing: "0.08em" }}
        >
          Staff access only · Momobucks POS
        </Typography>
      </Box>
    </Box>
  );
}
