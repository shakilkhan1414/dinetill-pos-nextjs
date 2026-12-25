import type { EscPosLogo } from "@momobucks/receipt";

/** The logo printed on every receipt, bill and refund slip: a fixed file in `public/brand` (not configurable). */
export const RECEIPT_LOGO_URL = "/brand/momobucks-logo.png";

/** 1bpp raster for ESC/POS `GS v 0` (rows padded to whole bytes, MSB first, 1 = black). */
export type Bitmap = EscPosLogo;

/** Printable dots across: 384 on 58mm paper, 576 on 80mm (and wider). */
export const logoMaxWidthDots = (paperWidthMm: number) => (paperWidthMm <= 58 ? 384 : 576);

/** Logos taller than this are scaled down (keeps receipts short): 136 dots ≈ 17 mm on a 203-dpi printer. */
const MAX_HEIGHT_DOTS = 136;
/**
 * Anything darker than this prints black. 170 (not 128) so the brand's mid-tone orange (luminance ≈ 130)
 * prints solid instead of vanishing into white paper; light greys and white stay paper.
 */
const THRESHOLD = 170;

/** RGBA pixels → 1bpp bitmap; transparent pixels count as white paper. */
export function toMonoBitmap(rgba: Uint8ClampedArray, width: number, height: number): Bitmap {
  const bytesPerRow = Math.ceil(width / 8);
  const data = new Uint8Array(bytesPerRow * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const a = rgba[i + 3] / 255;
      const lum = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      const onWhite = lum * a + 255 * (1 - a);
      if (onWhite < THRESHOLD) data[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return { width: bytesPerRow * 8, height, data };
}

const cache = new Map<string, Promise<Bitmap | undefined>>();

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Logo could not be loaded"));
    img.src = url;
  });
}

/**
 * Loads the shop logo and converts it to a printer bitmap (canvas → grayscale →
 * threshold → 1bpp). Width ≤ `maxWidthDots`, a multiple of 8, never upscaled.
 * Browser only; resolves `undefined` on any problem so printing goes on without it.
 */
export function loadLogoBitmap(url: string | null | undefined, maxWidthDots: number): Promise<Bitmap | undefined> {
  if (!url || typeof document === "undefined") return Promise.resolve(undefined);
  const key = `${maxWidthDots}|${url}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const p = (async () => {
    try {
      const img = await loadImage(url);
      const nw = img.naturalWidth;
      const nh = img.naturalHeight;
      if (!nw || !nh) return undefined;
      let scale = Math.min(1, maxWidthDots / nw, MAX_HEIGHT_DOTS / nh);
      let w = Math.floor((nw * scale) / 8) * 8;
      if (w < 8) w = 8;
      scale = w / nw;
      const h = Math.max(1, Math.round(nh * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return undefined;
      ctx.drawImage(img, 0, 0, w, h);
      return toMonoBitmap(ctx.getImageData(0, 0, w, h).data, w, h);
    } catch {
      return undefined;
    }
  })();
  cache.set(key, p);
  // Don't cache a failure forever (the logo may be fixed later).
  void p.then((b) => {
    if (!b) cache.delete(key);
  });
  return p;
}
