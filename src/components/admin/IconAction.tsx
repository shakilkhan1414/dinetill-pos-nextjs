"use client";

import type { MouseEvent, ReactNode } from "react";
import Link from "next/link";
import IconButton from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";
import { ui } from "@/theme/tokens";

/** Small icon button for a table row: `title` is the tooltip, `label` says what it acts on ("Edit Zinger Burger"). */
export default function IconAction({ title, label, icon, onClick, href, danger, disabled, pressed }: { title: string; label: string; icon: ReactNode; onClick?: (e: MouseEvent<HTMLElement>) => void; href?: string; danger?: boolean; disabled?: boolean; pressed?: boolean }) {
  const common = { size: "small", "aria-label": label, sx: { width: 36, height: 36, color: danger ? ui.bad : ui.muted, "&:hover": { color: danger ? ui.bad : ui.text }, "@media (pointer: coarse)": { width: 44, height: 44 } } } as const;
  if (href) {
    return (
      <Tooltip title={title}>
        <IconButton component={Link} href={href} {...common}>
          {icon}
        </IconButton>
      </Tooltip>
    );
  }
  const button = (
    <IconButton {...common} onClick={onClick} disabled={disabled} aria-pressed={pressed}>
      {icon}
    </IconButton>
  );
  // A disabled button gets no pointer events, so the tooltip needs a wrapper.
  return <Tooltip title={title}>{disabled ? <span>{button}</span> : button}</Tooltip>;
}
