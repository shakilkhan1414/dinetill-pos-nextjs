"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import ButtonBase from "@mui/material/ButtonBase";
import { brand } from "@/theme/theme";

/** `/admin` is active only on itself; other items also on their sub-paths. */
function isActive(pathname: string, href: string) {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(href + "/");
}

export default function NavLink({ href, label, icon }: { href: string; label: string; icon: ReactNode }) {
  const active = isActive(usePathname(), href);
  return (
    <ButtonBase
      component={Link}
      href={href}
      aria-current={active ? "page" : undefined}
      sx={{
        width: "100%",
        justifyContent: "flex-start",
        gap: 1.5,
        px: 1.5,
        py: 1.1,
        borderRadius: "12px",
        fontSize: 14.5,
        fontWeight: active ? 700 : 500,
        color: active ? brand.cream : "rgba(251,246,238,0.78)",
        bgcolor: active ? "rgba(251,246,238,0.12)" : "transparent",
        position: "relative",
        transition: "background-color 150ms, color 150ms",
        "&:hover": { bgcolor: "rgba(251,246,238,0.08)", color: brand.cream },
        "&::before": active
          ? {
              content: '""',
              position: "absolute",
              left: -12,
              top: 8,
              bottom: 8,
              width: 4,
              borderRadius: 4,
              bgcolor: brand.saffron,
            }
          : undefined,
        "& svg": { color: active ? brand.saffron : "inherit" },
      }}
    >
      {icon}
      {label}
    </ButtonBase>
  );
}
