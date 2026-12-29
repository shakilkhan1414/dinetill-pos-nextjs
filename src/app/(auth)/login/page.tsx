import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { ChefHat, ReceiptText, Smartphone } from "lucide-react";
import Logo from "@/components/brand/Logo";
import { currentUser } from "@/lib/rbac/page";
import { postLoginRedirect } from "@/lib/rbac/routes";
import { ui } from "@/theme/tokens";
import LoginForm, { LoginCard } from "./LoginForm";

export const metadata: Metadata = { title: "Sign in" };

/** Already signed in → straight to the role home instead of showing the form. */
async function SignedInRedirect() {
  const user = await currentUser();
  if (user) redirect(postLoginRedirect(user));
  return null;
}

const POINTS = [
  { icon: ReceiptText, title: "One-tap checkout", text: "Cash, card and mobile wallets, split any way the guest asks." },
  { icon: ChefHat, title: "Kitchen in step", text: "Orders reach the kitchen screen the moment they are placed." },
  { icon: Smartphone, title: "Any screen", text: "The same till on a phone, a tablet or the counter." },
];

export default function LoginPage() {
  return (
    <Box component="main" sx={{ minHeight: "100dvh", display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 1.1fr) minmax(0, 1fr)" }, bgcolor: ui.surface }}>
      <Suspense fallback={null}>
        <SignedInRedirect />
      </Suspense>
      <Box
        sx={{
          display: { xs: "none", md: "flex" },
          flexDirection: "column",
          justifyContent: "space-between",
          gap: 6,
          p: { md: 5, lg: 7 },
          bgcolor: ui.ink,
          color: ui.onInk,
        }}
      >
        <Logo size={42} />
        <Box>
          <Typography component="p" sx={{ fontSize: "clamp(2rem, 1rem + 2.6vw, 3.4rem)", fontWeight: 700, letterSpacing: "-0.035em", lineHeight: 1.08, maxWidth: 520, textWrap: "balance" }}>
            Take the order, feed the table, close the day.
          </Typography>
          <Box component="ul" sx={{ listStyle: "none", m: 0, mt: 5, p: 0, display: "grid", gap: 2.5, maxWidth: 460 }}>
            {POINTS.map(({ icon: Icon, title, text }) => (
              <Box component="li" key={title} sx={{ display: "flex", gap: 2 }}>
                <Box component="span" aria-hidden sx={{ display: "block", color: ui.accent, flexShrink: 0, mt: "2px" }}>
                  <Icon size={22} />
                </Box>
                <Box>
                  <Typography sx={{ fontWeight: 650 }}>{title}</Typography>
                  <Typography sx={{ color: ui.onInkMuted, fontSize: 15 }}>{text}</Typography>
                </Box>
              </Box>
            ))}
          </Box>
        </Box>
        <Typography sx={{ color: ui.onInkMuted, fontSize: 13.5 }}>For restaurant staff. Accounts are created by the owner.</Typography>
      </Box>
      <Box sx={{ display: "grid", alignContent: "center", justifyItems: "center", px: { xs: 2.5, sm: 4 }, py: 5 }}>
        <Box sx={{ width: "100%", maxWidth: 380 }}>
          <Suspense fallback={<LoginCard />}>
            <LoginForm />
          </Suspense>
        </Box>
      </Box>
    </Box>
  );
}
