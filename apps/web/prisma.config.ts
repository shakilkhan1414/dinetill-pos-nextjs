import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    url: process.env["DATABASE_URL"],
    // Pre-created shadow DB so `migrate dev` never creates/drops databases.
    shadowDatabaseUrl: process.env["SHADOW_DATABASE_URL"],
  },
});
