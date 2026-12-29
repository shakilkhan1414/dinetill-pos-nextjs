import { z } from "zod";

/** Login form fields; shared by the client form (RHF) and the server action. */
export const loginSchema = z.object({
  username: z.string().trim().min(1, "Enter your username").max(64),
  password: z.string().min(1, "Enter your password").max(256),
});

export type LoginInput = z.infer<typeof loginSchema>;

export type LoginError = "invalid" | "locked" | "unavailable";

export const LOGIN_ERROR_MESSAGES: Record<LoginError, string> = {
  invalid: "Invalid username or password",
  locked: "Too many attempts. Try again in 15 minutes.",
  unavailable: "Couldn't sign you in just now. Check the connection and try again.",
};

/** Maps Auth.js's `?error=…&code=…` (no-JS callback redirect) to our message key. */
export function loginErrorFromParams(error: string | null, code: string | null): LoginError | null {
  if (!error) return null;
  return code === "locked" ? "locked" : "invalid";
}
