import "dotenv/config";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../src/generated/prisma/client";
import { runSeed } from "./seed-data";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const prisma = new PrismaClient({ adapter: new PrismaMariaDb(url) });
  try {
    // `npm run db:seed -- --force-dev`: seed a dev DB that already has a non-demo super admin.
    await runSeed(prisma, { force: process.argv.includes("--force-dev") });
    console.log("Seed complete.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
