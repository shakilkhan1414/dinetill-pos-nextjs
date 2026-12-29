import "dotenv/config";
import { pathToFileURL } from "node:url";
import * as bcrypt from "@node-rs/bcrypt";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../src/generated/prisma/client";
import { USERNAME_RE } from "../src/server/employees/schemas";
import { validatePassword } from "../src/server/employees/passwords";
import { DEMO_USERS, seedFoundation } from "./seed-data";

/**
 * Production seed (`npm run db:seed:prod`). Idempotent; never creates demo
 * data or a printer, never overwrites an edited role (see seedFoundation).
 *
 * - Refuses (whatever NODE_ENV is) while any demo account (admin / manager / kitchen /
 *   cashier) still accepts its dev password or a demo credential.
 * - Creates the first SUPER_ADMIN from INITIAL_ADMIN_USERNAME /
 *   INITIAL_ADMIN_PASSWORD (validated; mustChangePassword = true, so the
 *   owner replaces it on first sign-in). Skipped when an active super admin
 *   already exists; the env values are then not needed.
 */

const BCRYPT_COST = 12;

export class ProductionSeedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProductionSeedError";
  }
}

export type ProductionSeedEnv = {
  NODE_ENV?: string;
  INITIAL_ADMIN_USERNAME?: string;
  INITIAL_ADMIN_PASSWORD?: string;
};

export type ProductionSeedResult = { ownerCreated: boolean; ownerUsername: string | null };


/**
 * Live (not deleted) demo accounts (admin / manager / cashier) that still
 * accept their demo password. Returned as `username (password)` labels.
 */
export async function liveDemoCredentials(prisma: PrismaClient): Promise<string[]> {
  const rows = await prisma.user.findMany({
    where: { username: { in: DEMO_USERS.map((u) => u.username) }, deletedAt: null },
    select: { username: true, passwordHash: true },
  });
  const found: string[] = [];
  for (const r of rows) {
    const demo = DEMO_USERS.find((u) => u.username === r.username)!;
    if (await bcrypt.compare(demo.password, r.passwordHash)) found.push(`${r.username} (password)`);
  }
  return found;
}

/**
 * @param opts.allowDemoCredentials TEST-ONLY opt-out of the demo-credential
 *   refusal (a function argument on purpose: no env var can switch it off).
 */
export async function runProductionSeed(
  prisma: PrismaClient,
  env: ProductionSeedEnv = process.env,
  opts: { allowDemoCredentials?: boolean } = {},
): Promise<ProductionSeedResult> {
  // Regardless of NODE_ENV: a database with working demo credentials must never be seeded for production.
  if (!opts.allowDemoCredentials) {
    const demo = await liveDemoCredentials(prisma);
    if (demo.length) {
      throw new ProductionSeedError(
        `Refusing to seed: demo credentials are still live (${demo.join(", ")}). Delete those accounts or change their passwords first.`,
      );
    }
  }

  const existingOwner = await prisma.user.findFirst({
    where: { isActive: true, deletedAt: null, role: { name: "SUPER_ADMIN" } },
    select: { id: true },
  });

  // Validate the owner credentials before writing anything.
  let owner: { username: string; password: string } | null = null;
  if (!existingOwner) {
    const username = (env.INITIAL_ADMIN_USERNAME ?? "").trim().toLowerCase();
    const password = env.INITIAL_ADMIN_PASSWORD ?? "";
    if (!username || !password) {
      throw new ProductionSeedError("INITIAL_ADMIN_USERNAME and INITIAL_ADMIN_PASSWORD must be set to create the first owner account.");
    }
    if (!USERNAME_RE.test(username)) {
      throw new ProductionSeedError("INITIAL_ADMIN_USERNAME must be 3–32 characters: a–z, 0–9, dot, dash or underscore.");
    }
    if (DEMO_USERS.some((u) => u.password === password)) {
      throw new ProductionSeedError("INITIAL_ADMIN_PASSWORD must not be a development demo password.");
    }
    const settings = await prisma.shopSettings.findFirst({ where: { branch: { code: "MAIN" } }, select: { passwordMinLength: true } });
    const pwError = validatePassword(password, settings?.passwordMinLength ?? 8);
    if (pwError) throw new ProductionSeedError(`INITIAL_ADMIN_PASSWORD: ${pwError}`);
    if (await prisma.user.findUnique({ where: { username }, select: { id: true } })) {
      throw new ProductionSeedError(`A user named "${username}" already exists; choose another INITIAL_ADMIN_USERNAME.`);
    }
    owner = { username, password };
  }

  const { branchId, roleIds } = await seedFoundation(prisma);
  if (!owner) return { ownerCreated: false, ownerUsername: null };
  return createOwner(prisma, branchId, roleIds.get("SUPER_ADMIN")!, owner);
}

async function createOwner(
  prisma: PrismaClient,
  branchId: number,
  superAdminRoleId: number,
  owner: { username: string; password: string },
): Promise<ProductionSeedResult> {
  const passwordHash = await bcrypt.hash(owner.password, { cost: BCRYPT_COST });
  await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        username: owner.username,
        passwordHash,
        name: "Owner",
        roleId: superAdminRoleId,
        branchId,
        mustChangePassword: true,
      },
    });
    await tx.employee.create({
      data: { userId: user.id, branchId, name: "Owner", designation: "Owner", maxDiscountPercent: "100" },
    });
  });
  return { ownerCreated: true, ownerUsername: owner.username };
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const prisma = new PrismaClient({ adapter: new PrismaMariaDb(url) });
  try {
    const r = await runProductionSeed(prisma);
    console.log(
      r.ownerCreated
        ? `Production seed complete. Owner account "${r.ownerUsername}" created; it must change its password at first sign-in.`
        : "Production seed complete. An owner account already exists; no user was created.",
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e instanceof ProductionSeedError ? `Error: ${e.message}` : e);
    process.exit(1);
  });
}
