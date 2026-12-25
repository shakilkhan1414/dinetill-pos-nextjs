"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import Button, { type ButtonProps } from "@mui/material/Button";

type LinkButtonProps = Pick<ButtonProps, "variant" | "size" | "color" | "startIcon" | "endIcon" | "sx" | "fullWidth"> & {
  href: string;
  children: ReactNode;
};

/** MUI Button rendered as a Next Link (usable from Server Components). */
export default function LinkButton({ href, ...props }: LinkButtonProps) {
  return <Button component={Link} href={href} {...props} />;
}
