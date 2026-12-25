#!/usr/bin/env node
/**
 * Stages a self-contained copy of the print bridge for packaging:
 *
 *   <out>/dist/**            compiled bridge (apps/print-bridge/dist, no source maps)
 *   <out>/scripts/*          raw-print.ps1, launch-hidden.vbs, install-task.ps1, uninstall-task.ps1
 *   <out>/package.json       (type: module, version)
 *   <out>/README.md
 *   <out>/node_modules/**    production dependencies only (serialport and its
 *                            dependencies, with their prebuilt Windows binaries),
 *                            copied from the installed workspace - no network.
 *
 * Usage: node scripts/bridge/stage-bridge.mjs --app apps/print-bridge --out <folder> [--root <repo>]
 * The output folder must not exist yet (or be empty).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));

/** Node-style lookup: <dir>/node_modules/<name>, walking up from `fromDir` to `stopAt`. */
export function findPackageDir(name, fromDir, stopAt) {
  let dir = path.resolve(fromDir);
  const stop = path.resolve(stopAt);
  for (;;) {
    const candidate = path.join(dir, "node_modules", name);
    if (fs.existsSync(path.join(candidate, "package.json"))) return candidate;
    if (dir === stop || path.dirname(dir) === dir) return null;
    dir = path.dirname(dir);
  }
}

/**
 * Production dependency closure of the package in `appDir`. Returns
 * [{ name, version, src, rel }] sorted by rel, where `rel` is the path below
 * the staged node_modules (nested node_modules kept, so differing versions
 * of the same package stay apart).
 */
export function collectDeps(appDir, repoRoot) {
  const app = path.resolve(appDir);
  const root = path.resolve(repoRoot);
  const found = new Map(); // src -> entry
  const byRel = new Map();

  const relFor = (src) => {
    const base = src.startsWith(path.join(app, "node_modules") + path.sep) ? app : root;
    const rel = path.relative(path.join(base, "node_modules"), src);
    if (rel.startsWith("..")) throw new Error(`Dependency outside node_modules: ${src}`);
    return rel.split(path.sep).join("/");
  };

  const visit = (fromDir, pkgJson) => {
    const deps = { ...(pkgJson.optionalDependencies ?? {}), ...(pkgJson.dependencies ?? {}) };
    for (const name of Object.keys(deps).sort()) {
      const src = findPackageDir(name, fromDir, root);
      if (!src) {
        if (pkgJson.optionalDependencies && name in pkgJson.optionalDependencies && !(pkgJson.dependencies && name in pkgJson.dependencies)) continue;
        throw new Error(`Dependency "${name}" of ${pkgJson.name} is not installed (run npm ci first)`);
      }
      if (found.has(src)) continue;
      const pj = readJson(path.join(src, "package.json"));
      const rel = relFor(src);
      if (byRel.has(rel) && byRel.get(rel).src !== src) throw new Error(`Two copies of ${name} map to node_modules/${rel}`);
      const entry = { name, version: pj.version, src, rel };
      found.set(src, entry);
      byRel.set(rel, entry);
      visit(src, pj);
    }
  };
  visit(app, readJson(path.join(app, "package.json")));
  return [...found.values()].sort((a, b) => a.rel.localeCompare(b.rel));
}

const SCRIPT_FILES = ["raw-print.ps1", "launch-hidden.vbs", "install-task.ps1", "uninstall-task.ps1"];

export function stageBridge({ appDir, outDir, repoRoot }) {
  const app = path.resolve(appDir);
  const out = path.resolve(outDir);
  const entry = path.join(app, "dist", "index.js");
  if (!fs.existsSync(entry)) throw new Error(`Build output not found: ${entry} (run npm run build -w apps/print-bridge)`);
  if (fs.existsSync(out) && fs.readdirSync(out).length > 0) throw new Error(`Output folder is not empty: ${out}`);
  fs.mkdirSync(out, { recursive: true });

  // Compiled code, without source maps (they embed the TypeScript source).
  fs.cpSync(path.join(app, "dist"), path.join(out, "dist"), { recursive: true, filter: (src) => !src.endsWith(".map") });
  fs.mkdirSync(path.join(out, "scripts"));
  for (const f of SCRIPT_FILES) fs.copyFileSync(path.join(app, "scripts", f), path.join(out, "scripts", f));
  fs.copyFileSync(path.join(app, "README.md"), path.join(out, "README.md"));

  const pkg = readJson(path.join(app, "package.json"));
  const slim = {
    name: pkg.name,
    version: pkg.version,
    private: true,
    description: pkg.description,
    type: pkg.type,
    main: pkg.main,
    scripts: { start: "node dist/index.js" },
    dependencies: pkg.dependencies,
  };
  fs.writeFileSync(path.join(out, "package.json"), JSON.stringify(slim, null, 2) + "\n");

  const deps = collectDeps(app, repoRoot);
  for (const d of deps) {
    // Nested node_modules are copied as their own entries (only the ones needed).
    fs.cpSync(d.src, path.join(out, "node_modules", ...d.rel.split("/")), {
      recursive: true,
      filter: (src) => !path.relative(d.src, src).split(path.sep).includes("node_modules"),
    });
  }
  return { deps, version: pkg.version };
}

function parse(argv) {
  const o = { app: "apps/print-bridge", out: "", root: process.cwd() };
  for (let i = 0; i < argv.length; i += 2) {
    const [k, v] = [argv[i], argv[i + 1]];
    if (k === "--app") o.app = v;
    else if (k === "--out") o.out = v;
    else if (k === "--root") o.root = v;
    else throw new Error(`Unknown option ${k}`);
  }
  if (!o.out) throw new Error("--out <folder> is required");
  return o;
}

const samePath = (a, b) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
if (process.argv[1] && samePath(path.resolve(process.argv[1]), fileURLToPath(import.meta.url))) {
  try {
    const o = parse(process.argv.slice(2));
    const { deps, version } = stageBridge({ appDir: path.resolve(o.root, o.app), outDir: o.out, repoRoot: o.root });
    console.log(`Staged print bridge ${version} with ${deps.length} production packages:`);
    for (const d of deps) console.log(`  ${d.rel}@${d.version}`);
  } catch (e) {
    console.error(`stage-bridge: ${e.message}`);
    process.exit(1);
  }
}
