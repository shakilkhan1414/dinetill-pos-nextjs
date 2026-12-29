import { isIP } from "node:net";

/** Recorded for a missing or malformed address. Never blocked (no shared-bucket DoS). */
export const UNKNOWN_IP = "unknown";

/** Lowercase, fully expanded IPv6 (8 groups of 4 hex digits), or null. */
function expandIpv6(v: string): string | null {
  let s = v.toLowerCase();
  // Embedded IPv4 tail (e.g. 64:ff9b::1.2.3.4) → two hex groups.
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (v4) {
    const p = v4[1].split(".").map(Number);
    s = s.slice(0, -v4[1].length) + ((p[0] << 8) | p[1]).toString(16) + ":" + ((p[2] << 8) | p[3]).toString(16);
  }
  const compressed = s.includes("::");
  const [head, tail] = compressed ? s.split("::") : [s, ""];
  const h = head ? head.split(":") : [];
  const t = compressed && tail ? tail.split(":") : [];
  const missing = 8 - h.length - t.length;
  if (compressed ? missing < 1 : h.length !== 8) return null;
  const groups = [...h, ...Array<string>(compressed ? missing : 0).fill("0"), ...t];
  return groups.map((g) => g.padStart(4, "0")).join(":");
}

/**
 * Canonical form of an address: IPv4 dotted quad (IPv4-mapped IPv6 unwrapped),
 * IPv6 lowercase and fully expanded; anything else → UNKNOWN_IP.
 */
export function canonicalIp(raw: string | undefined): string {
  const v = raw?.trim().replace(/^\[|\]$/g, "").replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, "");
  if (!v || v.length > 45) return UNKNOWN_IP;
  const kind = isIP(v);
  if (kind === 4) return v;
  if (kind === 6) return expandIpv6(v) ?? UNKNOWN_IP;
  return UNKNOWN_IP;
}

/**
 * Per-IP throttle bucket (Prisma string filter on LoginAttempt.ip): the IPv4
 * address itself, or the IPv6 /64 prefix (one host may own a whole /64).
 * Null for UNKNOWN_IP or anything non-canonical, which is never blocked.
 */
export function ipBucket(ip: string): { equals: string } | { startsWith: string } | null {
  if (!ip || ip === UNKNOWN_IP) return null;
  if (isIP(ip) === 4) return { equals: ip };
  const groups = ip.split(":");
  return isIP(ip) === 6 && groups.length === 8 ? { startsWith: groups.slice(0, 4).join(":") + ":" } : null;
}

export type ProxyTrust = { trustProxy: boolean; hops: number };

/**
 * TRUST_PROXY / TRUST_PROXY_HOPS from the environment.
 * - TRUST_PROXY=true: the app is reachable ONLY through reverse proxies that
 *   append the peer address to X-Forwarded-For. Only then is the per-IP login
 *   block enforced.
 * - TRUST_PROXY_HOPS (default 1, 1–10): the number of trusted proxies; the
 *   client address is the N-th entry from the RIGHT. 1 = the last hop, i.e. the
 *   address the single proxy saw. Safe default: entries further left are
 *   whatever the client sent (the first hop is only right behind a proxy that
 *   overwrites the header). Never set it higher than the real proxy count.
 */
export function proxyTrustFromEnv(
  env: { TRUST_PROXY?: string; TRUST_PROXY_HOPS?: string } = process.env as { TRUST_PROXY?: string; TRUST_PROXY_HOPS?: string },
): ProxyTrust {
  const n = Number(env.TRUST_PROXY_HOPS ?? "1");
  return { trustProxy: env.TRUST_PROXY === "true", hops: Number.isInteger(n) && n >= 1 && n <= 10 ? n : 1 };
}

/**
 * Client address for LoginAttempt / audit rows and (only with TRUST_PROXY)
 * the per-IP login block.
 *
 * `next start` fills X-Forwarded-For from the socket only when the request
 * carries none, so without a trusted proxy the last hop is the socket address
 * for honest clients but forgeable by anyone: it is recorded, never used to
 * block. With TRUST_PROXY=true the hop chosen by TRUST_PROXY_HOPS is used.
 */
export function clientIp(headers: Headers, trust: ProxyTrust = proxyTrustFromEnv()): string {
  const hops = (headers.get("x-forwarded-for") ?? "").split(",").map((h) => h.trim()).filter(Boolean);
  const hop = trust.trustProxy ? hops[hops.length - trust.hops] : hops.at(-1);
  return canonicalIp(hop);
}
