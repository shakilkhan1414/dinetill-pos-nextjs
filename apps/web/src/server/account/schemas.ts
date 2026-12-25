import { z } from "zod";

/** Change-own-password form; shared by the client form (RHF) and the server action. */
export const changePasswordSchema = z
  .object({
    current: z.string().min(1, "Enter your current password").max(256),
    next: z.string().min(1, "Enter a new password").max(256),
    confirm: z.string().max(256),
  })
  .refine((v) => v.next === v.confirm, { path: ["confirm"], message: "Passwords do not match" });

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** Generic message for a wrong current password (counts toward the login throttle). */
export const WRONG_CURRENT_PASSWORD = "Current password is incorrect";
export const TOO_MANY_ATTEMPTS = "Too many attempts. Try again in 15 minutes.";
export const SAME_PASSWORD = "Choose a password different from the current one";
