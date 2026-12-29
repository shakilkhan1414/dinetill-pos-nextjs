import type { Metadata, Viewport } from "next";
import { Geist, Noto_Sans_Bengali } from "next/font/google";
import InitColorSchemeScript from "@mui/material/InitColorSchemeScript";
import Providers from "@/components/Providers";
import { COLOR_SCHEME_ATTRIBUTE } from "@/theme/theme";
import "./globals.css";

const sans = Geist({ variable: "--font-sans", subsets: ["latin"] });
// For the ৳ sign and Bangla names, which Geist doesn't have.
const bangla = Noto_Sans_Bengali({ variable: "--font-bangla", subsets: ["bengali"], preload: false });

export const metadata: Metadata = {
  title: { default: "DineTill", template: "%s · DineTill" },
  description: "Restaurant point of sale: till, tables, kitchen display and back office",
  applicationName: "DineTill",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  colorScheme: "light dark",
  themeColor: "#0f1b24",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The inline script below sets the colour scheme before the first paint, which React must not undo.
    <html lang="en" className={`${sans.variable} ${bangla.variable}`} suppressHydrationWarning>
      <body>
        <InitColorSchemeScript attribute={COLOR_SCHEME_ATTRIBUTE} defaultMode="system" />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
