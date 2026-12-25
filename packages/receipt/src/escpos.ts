import { layout } from "./layout";
import { sanitizeForPrinter } from "./text";
import type { Line, LaidOutLine } from "./types";

export type EscPosLogo = {
  /** Pixels; each row is padded to whole bytes. */
  width: number;
  height: number;
  /** 1 bit per pixel, row-major, MSB first, 1 = black. */
  data: Uint8Array;
};

export type EscPosOptions = {
  charsPerLine: number;
  /** Printed instead of `৳` (e.g. "Tk"). */
  currencyLabel: string;
  /** ESC t n character code table. */
  codePage?: number;
  logo?: EscPosLogo;
  cut: boolean;
  openDrawer: boolean;
  copies?: number;
};

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

const INIT = [ESC, 0x40];
/** ESC p 0 25 250: pulse drawer pin 2 for 50 ms on / 500 ms off. */
const DRAWER_KICK = [ESC, 0x70, 0x00, 0x19, 0xfa];
/** Feed past the cutter, then GS V 66 0 (partial cut). */
const FEED_AND_CUT = [ESC, 0x64, 0x04, GS, 0x56, 0x42, 0x00];
/** Without a cutter: feed so the paper can be torn off. */
const TEAR_FEED = [ESC, 0x64, 0x04];

/** Replace every text field with printer-safe ASCII (`৳` → label). */
export function sanitizeLines(lines: Line[], currencyLabel: string): Line[] {
  return lines.map((l) => {
    if (l.kind === "text") return { ...l, text: sanitizeForPrinter(l.text, currencyLabel) };
    if (l.kind === "row") return { ...l, left: sanitizeForPrinter(l.left, currencyLabel), right: sanitizeForPrinter(l.right, currencyLabel) };
    return l;
  });
}

function append(out: number[], more: number[]) {
  for (const b of more) out.push(b);
}

const byte = (n: number) => Math.max(0, Math.min(255, Math.floor(n)));

function rasterLogo(logo: EscPosLogo): number[] {
  const bytesPerRow = Math.ceil(logo.width / 8);
  const h = Math.max(0, Math.floor(logo.height));
  const size = bytesPerRow * h;
  if (bytesPerRow === 0 || h === 0 || logo.data.length < size) return [];
  return [
    ESC, 0x61, 0x01, // center the image
    GS, 0x76, 0x30, 0x00,
    bytesPerRow & 0xff, bytesPerRow >> 8,
    h & 0xff, h >> 8,
  ].concat(Array.from(logo.data.subarray(0, size)), [LF]);
}

/** One copy of the document body (after ESC @). */
function body(laid: LaidOutLine[], opts: EscPosOptions): number[] {
  const out: number[] = [];
  let align = -1;
  let bold = -1;
  let size = -1;
  const reset = () => {
    align = bold = size = -1;
  };
  let endsWithCut = false;
  for (const l of laid) {
    endsWithCut = false;
    if ("text" in l) {
      const a = l.align === "center" ? 1 : l.align === "right" ? 2 : 0;
      const b = l.bold ? 1 : 0;
      const s = l.size === "double" ? 0x11 : 0x00;
      if (a !== align) out.push(ESC, 0x61, (align = a));
      if (b !== bold) out.push(ESC, 0x45, (bold = b));
      if (s !== size) out.push(GS, 0x21, (size = s));
      for (const ch of l.text) {
        const c = ch.charCodeAt(0);
        out.push(c >= 0x20 && c < 0x7f ? c : 0x3f);
      }
      out.push(LF);
    } else if (l.kind === "feed") {
      out.push(ESC, 0x64, byte(l.lines));
    } else if (l.kind === "logo") {
      if (opts.logo) {
        append(out, rasterLogo(opts.logo));
        reset();
      }
    } else {
      if (opts.cut) {
        out.push(...FEED_AND_CUT);
        endsWithCut = true;
      }
    }
  }
  if (!endsWithCut) out.push(...(opts.cut ? FEED_AND_CUT : TEAR_FEED));
  return out;
}

/**
 * ESC/POS bytes: ESC @, optional ESC t n, per-line ESC a / ESC E / GS !,
 * GS v 0 raster logo, feed + GS V 66 0 partial cut, ESC p drawer kick (once).
 * The whole document repeats `copies` times.
 */
export function toEscPos(lines: Line[], opts: EscPosOptions): Uint8Array {
  const laid = layout(sanitizeLines(lines, opts.currencyLabel), opts.charsPerLine);
  const doc = body(laid, opts);
  const head = [...INIT, ...(opts.codePage != null ? [ESC, 0x74, byte(opts.codePage)] : [])];
  const copies = Math.max(1, Math.min(10, Math.floor(opts.copies ?? 1)));
  const out: number[] = [];
  for (let i = 0; i < copies; i++) {
    out.push(...head);
    if (i === 0 && opts.openDrawer) out.push(...DRAWER_KICK);
    append(out, doc);
  }
  return Uint8Array.from(out);
}
