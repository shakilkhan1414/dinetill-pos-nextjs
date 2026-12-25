import Image from "next/image";
import { brand } from "@/theme/theme";

/** Steamed-momo glyph: cream dumpling with pleats on a momo-red tile, saffron steam. */
export function MomoGlyph({ size = 40, title }: { size?: number; title?: string }) {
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
      {/* steam */}
      <g fill="none" stroke={brand.saffron} strokeWidth="2.2" strokeLinecap="round">
        <path d="M18 16.5c-1.8-1.6-1.8-3.2 0-4.8s1.8-3.2 0-4.8" />
        <path d="M24 15.5c-1.8-1.6-1.8-3.2 0-4.8s1.8-3.2 0-4.8" />
        <path d="M30 16.5c-1.8-1.6-1.8-3.2 0-4.8s1.8-3.2 0-4.8" />
      </g>
      {/* dumpling */}
      <path
        d="M9.5 33.5C9.5 25.6 16 20.5 24 20.5S38.5 25.6 38.5 33.5c0 3.3-5 4.9-14.5 4.9S9.5 36.8 9.5 33.5Z"
        fill={brand.cream}
      />
      <g fill="none" stroke={brand.red} strokeWidth="1.6" strokeLinecap="round" opacity="0.85">
        <path d="M24 21.5c-3.6 2.6-5.6 6.2-6.6 11" />
        <path d="M24 21.5c-1.5 3-2.2 6.6-2.3 11.6" />
        <path d="M24 21.5c1.5 3 2.2 6.6 2.3 11.6" />
        <path d="M24 21.5c3.6 2.6 5.6 6.2 6.6 11" />
      </g>
      <circle cx="24" cy="21" r="2.1" fill={brand.cream} stroke={brand.red} strokeWidth="1.4" />
    </svg>
  );
}

/** Drink glyph: a cream cup with a straw on a saffron tile (MomoGlyph's tile is red). */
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
  /** Side-by-side layout (circle left, lettering right) for slim header bars. */
  horizontal?: boolean;
  /** Small caption under the wordmark, e.g. "Point of Sale". */
  caption?: string;
};

/** The owner's logo (public/brand/momobucks-logo.png, 640x350). */
const LOGO_RATIO = 640 / 350;
const LOGO_H_SRC = {
  dark: { src: "/brand/momobucks-logo-h.png", ratio: 1102 / 257 },
  light: { src: "/brand/momobucks-logo-h-white.png", ratio: 1126 / 253 },
} as const;
const LOGO_SRC = { dark: "/brand/momobucks-logo.png", light: "/brand/momobucks-logo-white.png" } as const;

/** Momobucks logo image: the white-lettered version on dark backgrounds ("light" tone), the coloured one on light pages. */
export default function Logo({ size = 40, tone = "dark", glyphOnly = false, horizontal = false, caption }: LogoProps) {
  if (glyphOnly) return <MomoGlyph size={size} title="Momobucks" />;
  if (horizontal) {
    const h = Math.round(size * 1.15);
    const { src, ratio } = LOGO_H_SRC[tone];
    return (
      <span style={{ display: "inline-flex" }} aria-label="Momobucks" role="img">
        <Image src={src} alt="" width={Math.round(h * ratio)} height={h} priority style={{ display: "block", height: h, width: "auto" }} />
      </span>
    );
  }
  const height = Math.round(size * 1.6);
  const width = Math.round(height * LOGO_RATIO);
  return (
    <span
      style={{ display: "inline-flex", flexDirection: "column", alignItems: "center", gap: size * 0.18 }}
      aria-label={caption ? `Momobucks ${caption}` : "Momobucks"}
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
