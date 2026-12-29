/**
 * Pure password rules shared by the employee services and client forms.
 * Never log or echo the values passed in.
 */

/** bcrypt only uses the first 72 bytes; longer passwords are rejected, never truncated. */
export const PASSWORD_MAX_BYTES = 72;
/** Hard floor regardless of ShopSettings.passwordMinLength. */
export const PASSWORD_MIN_FLOOR = 6;


const utf8Length = (s: string) => new TextEncoder().encode(s).length;

/** Effective minimum: the configured value, never below the floor. */
export function effectiveMinLength(minLen: number): number {
  return Math.max(PASSWORD_MIN_FLOOR, Number.isFinite(minLen) ? Math.floor(minLen) : PASSWORD_MIN_FLOOR);
}

/** Returns a user-facing error, or null when the password is acceptable. */
export function validatePassword(pw: string, minLen: number): string | null {
  const min = effectiveMinLength(minLen);
  if (pw.trim() === "") return "Password cannot be blank";
  if ([...pw].length < min) return `Password must be at least ${min} characters`;
  if (utf8Length(pw) > PASSWORD_MAX_BYTES) return `Password is too long (at most ${PASSWORD_MAX_BYTES} bytes)`;
  return null;
}

