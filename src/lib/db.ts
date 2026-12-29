import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "@/generated/prisma/client";

/**
 * Prisma client singleton (Prisma 7 + MariaDB/MySQL driver adapter).
 * Cached on globalThis in development so Next.js hot reloads don't open a new
 * connection pool on every change.
 */
function createPrismaClient() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set (see .env.example)");
  // The adapter accepts mysql:// URLs and rewrites them to mariadb://.
  const adapter = new PrismaMariaDb(url);
  // At a rush (or right after a start) every connection can be busy for a moment: queue for one instead of failing after Prisma's default 2 s.
  return new PrismaClient({ adapter, transactionOptions: { maxWait: 10_000, timeout: 15_000 } });
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
