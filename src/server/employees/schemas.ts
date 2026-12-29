import Decimal from "decimal.js";
import { z } from "zod";

/** Shared Zod schemas + messages for employee forms (client, via RHF) and server code. */

export const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
/** Discount limit a non-super-admin may grant (the CASHIER role default). */
export const NON_ADMIN_DISCOUNT_CAP = 10;
export const EMPLOYEE_STATUSES = ["active", "inactive", "all"] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

export const EMPLOYEE_NOT_FOUND = "Employee not found";
export const USERNAME_TAKEN = "This username is already taken";
export const ROLE_NOT_ALLOWED = "Only a super admin can assign this role";
export const ROLE_NOT_FOUND = "Choose a role";
export const LAST_ADMIN = "The last active super admin cannot be removed";
export const NO_ACCOUNT = "This employee has no login account";
export const HAS_ACCOUNT = "This employee already has a login account";
export const SALARY_NOT_ALLOWED = "You are not allowed to set salary";
export const USERNAME_DELETE_CLASH = "Could not free this username. Please try again.";
export const discountCapMessage = (cap: number) => `Discount limit can be at most ${cap}%`;

const cleanName = z
  .string()
  .transform((s) => s.trim().replace(/\s+/g, " "))
  .pipe(z.string().min(2, "Name must be at least 2 characters").max(80, "Name must be at most 80 characters"));

/** Trimmed optional text; blank → null. */
const optionalText = (max: number, label: string) =>
  z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().max(max, `${label} must be at most ${max} characters`))
    .transform((s) => (s === "" ? null : s))
    .nullable()
    .optional();

const MONEY_RE = /^\d{1,10}(\.\d{1,2})?$/;
const money = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .pipe(z.string().regex(MONEY_RE, "Enter an amount with up to 2 decimals"))
  .transform((s) => new Decimal(s).toFixed(2));

const PCT_RE = /^\d{1,3}(\.\d{1,2})?$/;
const percent = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .pipe(
    z
      .string()
      .regex(PCT_RE, "Enter a percent with up to 2 decimals")
      .refine((s) => new Decimal(s).lte(100), "At most 100%"),
  )
  .transform((s) => new Decimal(s).toFixed(2));

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const ymd = z
  .string()
  .trim()
  .refine((s) => {
    if (!YMD_RE.test(s)) return false;
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "Enter a valid date");

export const usernameSchema = z
  .string()
  .transform((s) => s.trim().toLowerCase())
  .pipe(z.string().regex(USERNAME_RE, "3–32 characters: a–z, 0–9, dot, dash or underscore"));

/** Length rules (settings min, 72-byte max) are checked by the service via validatePassword. */
export const passwordSchema = z.string().min(1, "Enter a password").max(256, "Password is too long");

export const idSchema = z.number().int().positive();

export const accountInput = z.object({
  username: usernameSchema,
  password: passwordSchema,
  roleId: idSchema,
});
export type AccountInput = z.input<typeof accountInput>;

const employeeFields = {
  name: cleanName,
  phone: optionalText(30, "Phone"),
  address: optionalText(500, "Address"),
  nid: optionalText(40, "NID"),
  designation: optionalText(80, "Designation"),
  joinDate: z
    .union([ymd, z.literal("")])
    .transform((s) => (s === "" ? null : s))
    .nullable()
    .optional(),
  /** Omitted = unchanged (update) / 0 (create). Requires `reports.financial`. */
  salary: money.optional(),
  maxDiscountPercent: percent,
};

export const employeeUpdateInput = z.object(employeeFields);
export const employeeInput = z.object({ ...employeeFields, account: accountInput.optional() });
export type EmployeeInput = z.input<typeof employeeInput>;
export type EmployeeUpdateInput = z.input<typeof employeeUpdateInput>;

export const ROLE_LABEL: Record<string, string> = { SUPER_ADMIN: "Super admin", MANAGER: "Manager", CASHIER: "Cashier", KITCHEN: "Kitchen" };
export const roleLabel = (name: string) => ROLE_LABEL[name] ?? name;
