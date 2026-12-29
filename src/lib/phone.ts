/**
 * One spelling per phone number, so a customer is found again however it was
 * typed: spaces, dashes and brackets go, and the Bangladesh country code
 * becomes the local 0 ("+880 1711-000000" → "01711000000").
 */
export function normalisePhone(raw: string): string {
  const s = raw.trim().replace(/[\s().-]/g, "").replace(/^00/, "+");
  return s.replace(/^\+?880(?=1\d{9}$)/, "0");
}

export const isPhone = (s: string): boolean => /^\+?\d{6,15}$/.test(s);
