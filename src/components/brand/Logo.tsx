import Image from "next/image";
import { brand } from "@/theme/theme";

/** DineTill mark: a serving cloche on a till slot with the receipt coming out. Same drawing as public/brand/dinetill-mark.svg. */
export function AppMark({ size = 40, title }: { size?: number; title?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      style={{ flexShrink: 0, display: "block" }}
    >
      <rect width="48" height="48" rx="13" fill={brand.red} />
      {/* cloche */}
      <circle cx="24" cy="9.6" r="2.6" fill={brand.cream} />
      <path d="M10.5 24.5a13.5 13.5 0 0 1 27 0Z" fill={brand.cream} />
      <path d="M15.6 21.6a8.8 8.8 0 0 1 5.2-5.7" fill="none" stroke={brand.red} strokeWidth="1.9" strokeLinecap="round" />
      {/* till slot */}
      <rect x="7" y="26.3" width="34" height="4.4" rx="2.2" fill={brand.saffron} />
      {/* receipt */}
      <path d="M15.5 32.5h17v9.2l-2.83-2-2.84 2-2.83-2-2.83 2-2.84-2-2.83 2Z" fill={brand.cream} />
      <path d="M19.5 35.8h9" fill="none" stroke={brand.red} strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

/** Drink glyph: a cream cup with a straw on a saffron tile (food icons in the category rail use a red tile). */
export function DrinkGlyph({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden style={{ flexShrink: 0, display: "block" }}>
      <rect width="48" height="48" rx="13" fill={brand.saffron} />
      {/* straw */}
      <path d="M25 17.5 29 8h7" fill="none" stroke={brand.redDark} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      {/* lid and cup */}
      <rect x="11" y="15" width="26" height="5" rx="2.5" fill={brand.cream} />
      <path d="M13.5 22h21l-2.6 16.2a3 3 0 0 1-3 2.5h-9.8a3 3 0 0 1-3-2.5Z" fill={brand.cream} />
      <path d="M15 28.5h18l-.9 6H15.9Z" fill={brand.red} />
    </svg>
  );
}

type LogoProps = {
  /** Glyph height in px; the wordmark scales with it. */
  size?: number;
  /** "light" for dark backgrounds. */
  tone?: "dark" | "light";
  /** Hide the wordmark (glyph only). */
  glyphOnly?: boolean;
  /** Side-by-side layout (mark left, lettering right) for slim header bars. */
  horizontal?: boolean;
  /** Small caption under the wordmark, e.g. "Point of Sale". */
  caption?: string;
};

/** Stacked logo (public/brand/dinetill-logo.png, 640x350). */
const LOGO_RATIO = 640 / 350;
const LOGO_H_SRC = {
  dark: { src: "/brand/dinetill-logo-h.png", ratio: 1028 / 256 },
  light: { src: "/brand/dinetill-logo-h-white.png", ratio: 1028 / 256 },
} as const;
const LOGO_SRC = { dark: "/brand/dinetill-logo.png", light: "/brand/dinetill-logo-white.png" } as const;

/** DineTill logo image: the white-lettered version on dark backgrounds ("light" tone), the coloured one on light pages. */
export default function Logo({ size = 40, tone = "dark", glyphOnly = false, horizontal = false, caption }: LogoProps) {
  if (glyphOnly) return <AppMark size={size} title="DineTill" />;
  if (horizontal) {
    const h = Math.round(size * 1.15);
    const { src, ratio } = LOGO_H_SRC[tone];
    return (
      <span style={{ display: "inline-flex" }} aria-label="DineTill" role="img">
        <Image src={src} alt="" width={Math.round(h * ratio)} height={h} priority style={{ display: "block", height: h, width: "auto" }} />
      </span>
    );
  }
  const height = Math.round(size * 1.6);
  const width = Math.round(height * LOGO_RATIO);
  return (
    <span
      style={{ display: "inline-flex", flexDirection: "column", alignItems: "center", gap: size * 0.18 }}
      aria-label={caption ? `DineTill ${caption}` : "DineTill"}
      role="img"
    >
      <Image src={LOGO_SRC[tone]} alt="" width={width} height={height} priority style={{ display: "block", height, width: "auto" }} />
      {caption ? (
        <span
          style={{
            fontSize: Math.max(10, size * 0.24),
            fontWeight: 600,
            letterSpacing: "0.22em",
            textTransform: "uppercase",
            color: tone === "light" ? "rgba(251,246,238,0.7)" : brand.muted,
          }}
        >
          {caption}
        </span>
      ) : null}
    </span>
  );
}
