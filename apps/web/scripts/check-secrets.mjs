#!/usr/bin/env node
/**
 * Secret scan for the repository (`npm run check:secrets` in apps/web).
 *
 * Scans every git-tracked file (or, with `--root <dir>`, every file under
 * that directory; used by the tests) and fails (exit 1) on:
 * - a committed env file (`.env`, `.env.local`, `.env.production`, … — only
 *   `*.example` templates may be committed);
 * - AUTH_SECRET / NEXTAUTH_SECRET / INITIAL_ADMIN_PASSWORD assigned a value
 *   (placeholders such as `""`, `<generate>` or `${VAR}` are fine);
 * - a database URL with an inline password;
 * - private keys, bcrypt hashes, AWS / GitHub / Slack / Stripe style tokens;
 * - apps/web/.env.example not carrying an empty AUTH_SECRET.
 * Prints file:line and the rule, never the matched value.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "generated", "coverage", "artifacts"]);
const SKIP_FILES = new Set(["package-lock.json"]);
const BINARY = /\.(png|jpe?g|gif|webp|ico|pdf|woff2?|ttf|otf|zip|gz|exe|dll|bin|xlsx)$/i;
const MAX_BYTES = 2_000_000;

const PLACEHOLDER = /^(|<.*|\$\{.*|\$env:.*|%\w+%|\.\.\.|x+|\*+|changeme|change-me|password|pass|secret|your[-_].*)$/i;

/** Reviewed exceptions: `file:line-substring` is not enough (lines move), so file + rule + reason. */
const ALLOWLIST = [
  { file: "apps/web/tests/server/settings/backup.test.ts", rule: "database URL with password", reason: "fake URL in a parser test (dry run, never connects)" },
];
const SECRET_KEYS = "AUTH_SECRET|NEXTAUTH_SECRET|INITIAL_ADMIN_PASSWORD";

/** Line rules: [name, regex, optional value check]. */
const RULES = [
  ["private key", /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/],
  ["bcrypt hash", /\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}/],
  ["AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["Stripe key", /\b[sr]k_live_[A-Za-z0-9]{16,}/],
  ["database URL with password", /\b(?:mysql|mariadb|postgres(?:ql)?|mongodb(?:\+srv)?):\/\/[^:@/\s"'`]+:([^@/\s"'`]+)@/, (m) => !PLACEHOLDER.test(m[1])],
  // env-file / shell style: KEY=value, export KEY=value, $env:KEY = "value", set KEY=value
  [
    "secret assigned a value",
    new RegExp(`^\\s*(?:export\\s+|set\\s+|\\$env:)?(?:${SECRET_KEYS})\\s*=\\s*(["']?)([^"'\\s#]*)\\1`),
    (m) => !PLACEHOLDER.test(m[2]),
  ],
  // code / YAML / JSON style with a quoted literal: KEY: "value", "KEY": "value", KEY = 'value'
  [
    "secret assigned a value",
    new RegExp(`\\b(?:${SECRET_KEYS})["']?\\s*[:=]\\s*(["'\`])([^"'\`]*)\\1`),
    (m) => !PLACEHOLDER.test(m[2]),
  ],
];

const ENV_FILE = /(^|\/)\.env(\.[^/]*)?$/;

function listTracked(repoRoot) {
  const out = execFileSync("git", ["ls-files", "-z"], { cwd: repoRoot, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return out.split("\0").filter(Boolean);
}

function listDir(root, rel = "") {
  return fs.readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) return SKIP_DIRS.has(e.name) ? [] : listDir(root, r);
    return [r];
  });
}

/** Returns findings `{ file, line, rule }` for the files under `root`. */
export function scanSecrets(root, files) {
  const findings = [];
  for (const file of files) {
    const base = path.posix.basename(file);
    if (SKIP_FILES.has(base) || BINARY.test(file) || file.split("/").some((s) => SKIP_DIRS.has(s))) continue;
    if (ENV_FILE.test(file) && !file.endsWith(".example")) {
      findings.push({ file, line: 0, rule: "committed env file (only *.example templates may be committed)" });
      continue;
    }
    const abs = path.join(root, file);
    let text;
    try {
      if (fs.statSync(abs).size > MAX_BYTES) continue;
      text = fs.readFileSync(abs, "utf8");
    } catch {
      continue; // deleted in the working tree
    }
    if (text.includes("\0")) continue;
    text.split(/\r?\n/).forEach((lineText, i) => {
      if (lineText.includes("check-secrets: ignore-line")) return;
      for (const [rule, re, check] of RULES) {
        const m = re.exec(lineText);
        if (m && (!check || check(m)) && !ALLOWLIST.some((a) => a.file === file && a.rule === rule)) {
          findings.push({ file, line: i + 1, rule });
        }
      }
    });
  }
  const example = files.find((f) => f === "apps/web/.env.example");
  if (example) {
    const text = fs.readFileSync(path.join(root, example), "utf8");
    if (!/^AUTH_SECRET=(""|'')?\s*$/m.test(text)) findings.push({ file: example, line: 0, rule: "AUTH_SECRET must be empty in .env.example" });
  }
  return findings;
}

function main(argv) {
  const i = argv.indexOf("--root");
  let root;
  let files;
  if (i >= 0) {
    root = path.resolve(argv[i + 1] ?? ".");
    files = listDir(root);
  } else {
    root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
    files = listTracked(root);
  }
  const findings = scanSecrets(root, files);
  if (findings.length) {
    console.error(`check-secrets: ${findings.length} finding(s):`);
    for (const f of findings) console.error(`  ${f.file}${f.line ? `:${f.line}` : ""}  ${f.rule}`);
    process.exit(1);
  }
  console.log(`check-secrets: OK (${files.length} files scanned)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
