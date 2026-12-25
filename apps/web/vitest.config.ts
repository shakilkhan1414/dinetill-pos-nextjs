import "dotenv/config";
import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
  test: {
    environment: "node",
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["tests/**/*.test.ts"],
          exclude: ["tests/db/**"],
        },
      },
      {
        // DB integration tests share the single momobucks_test database, so
        // files must run one at a time. globalSetup applies pending migrations
        // (migrate deploy) and then truncates every app table (never migrate reset).
        extends: true,
        test: {
          name: "db",
          include: ["tests/db/**/*.test.ts"],
          fileParallelism: false,
          globalSetup: ["tests/db/global-setup.ts"],
          env: { DATABASE_URL: process.env.DATABASE_URL_TEST ?? "" },
          testTimeout: 20_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
