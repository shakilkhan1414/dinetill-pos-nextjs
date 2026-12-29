// Native bcrypt: hashes on a worker thread. A JavaScript one would hold up every other request for most of a second per sign-in.
import { compare, hash } from "@node-rs/bcrypt";

export const BCRYPT_COST = 12;

export function hashPassword(plain: string): Promise<string> {
  return hash(plain, { cost: BCRYPT_COST });
}

export function verifyPassword(plain: string, hashed: string): Promise<boolean> {
  return compare(plain, hashed);
}

/** Usernames are stored and looked up trimmed + lowercased. */
export function normalizeUsername(u: string): string {
  return u.trim().toLowerCase();
}
