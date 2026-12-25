#!/usr/bin/env node
/**
 * Checks the owner/developer documentation against the repository:
 *
 * 1. Every relative markdown link `[text](path)` / `[text](path#anchor)`
 *    points at an existing file, and the #anchor at an existing heading.
 * 2. Every repository path mentioned in the text or code blocks (relative to
 *    the repository root or to the markdown file's folder)
 *    (`scripts\deploy\start.ps1`, `apps/web/.env.production.example`, ...)
 *    exists, except files the installation creates (.env, logs, builds).
 * 3. Every `npm run <script>` (optionally `-w <workspace>`) names a script
 *    that exists in that package.json.
 *
 * Files checked: README.md, docs/*.md, apps/* /README.md, packages/* /README.md,
 * scripts/** /*.md. Exit code 1 with a list of problems.
 *
 *   node scripts/check-docs.mjs [files...]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Paths the docs may mention although they are not in the repository. */
const CREATED_LATER = [
  /(^|\/)\.env$/, // created by install.ps1 / by hand
  /(^|\/)\.env\.local$/,
  /^logs(\/|$)/,
  /^dist-bridge(\/|$)/,
  /(^|\/)\.next(\/|$)/,
  /(^|\/)node_modules(\/|$)/,
  /(^|\/)dist(\/|$)/,
  /^apps\/web\/storage(\/|$)/,
  /^apps\/web\/src\/generated(\/|$)/,
  /^docs\/PERFORMANCE\.md$/, // written by the performance task when measured
];

/** GitHub-style heading anchor. */
export function slugify(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/`/g, "")
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

export function headingAnchors(markdown) {
  const seen = new Map();
  const anchors = new Set();
  let fence = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;
    const m = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (!m) continue;
    const base = slugify(m[1].replace(/\[([^\]]*)\]\([^)]*\)/g, "$1"));
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    anchors.add(n === 0 ? base : `${base}-${n}`);
  }
  return anchors;
}

function stripFences(markdown) {
  let fence = false;
  return markdown
    .split(/\r?\n/)
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        fence = !fence;
        return "";
      }
      return fence ? "" : line;
    })
    .join("\n");
}

const PATH_RE = /(?<![\w./\\-])((?:scripts|apps|docs|packages)[\\/][A-Za-z0-9_.\-\\/[\]]*[A-Za-z0-9_\]])/g;

function readScripts(pkgFile) {
  if (!fs.existsSync(pkgFile)) return null;
  return JSON.parse(fs.readFileSync(pkgFile, "utf8")).scripts ?? {};
}

/** Problems found in one markdown file (strings, with line numbers). */
export function checkFile(file, root) {
  const problems = [];
  const text = fs.readFileSync(file, "utf8");
  const rel = path.relative(root, file).split(path.sep).join("/");
  const lines = text.split(/\r?\n/);
  const lineOf = (index) => text.slice(0, index).split(/\r?\n/).length;
  const anchorsCache = new Map();
  const anchorsFor = (f) => {
    if (!anchorsCache.has(f)) anchorsCache.set(f, headingAnchors(fs.readFileSync(f, "utf8")));
    return anchorsCache.get(f);
  };

  // 1. links (outside code fences)
  const prose = stripFences(text);
  const linkRe = /(?<!!)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)|!\[[^\]]*\]\(([^)\s]+)\)/g;
  for (const m of prose.matchAll(linkRe)) {
    const target = m[1] ?? m[2];
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue; // http:, https:, mailto:
    const [p, anchor] = target.split("#");
    const dest = p ? path.resolve(path.dirname(file), decodeURIComponent(p)) : file;
    const where = `${rel}:${lineOf(m.index)}`;
    if (!fs.existsSync(dest)) {
      problems.push(`${where}: broken link ${target}`);
      continue;
    }
    if (anchor && dest.endsWith(".md") && !anchorsFor(dest).has(anchor.toLowerCase())) {
      problems.push(`${where}: no heading for #${anchor} in ${path.relative(root, dest).split(path.sep).join("/")}`);
    }
  }

  // 2. repository paths (anywhere, including code blocks)
  lines.forEach((line, i) => {
    for (const m of line.matchAll(PATH_RE)) {
      let p = m[1].replace(/\\/g, "/").replace(/\/+$/, "");
      // "[docs/X.md](...)": drop a closing bracket that belongs to the markdown, not to a [slug] segment.
      while (p.endsWith("]") && (p.match(/\]/g) ?? []).length > (p.match(/\[/g) ?? []).length) p = p.slice(0, -1);
      if (/[<>*{}]/.test(line.slice(m.index, m.index + m[0].length + 1))) continue;
      if (CREATED_LATER.some((re) => re.test(p))) continue;
      if (!fs.existsSync(path.join(root, p)) && !fs.existsSync(path.join(path.dirname(file), p))) problems.push(`${rel}:${i + 1}: path does not exist: ${m[1]}`);
    }
  });

  // 3. npm scripts
  const rootScripts = readScripts(path.join(root, "package.json")) ?? {};
  lines.forEach((line, i) => {
    for (const m of line.matchAll(/npm (?:run|run-script) ([A-Za-z0-9:._-]+)((?:\s+(?:-w|--workspace)\s+[A-Za-z0-9/._-]+))?/g)) {
      const script = m[1];
      const ws = m[2] ? m[2].trim().split(/\s+/)[1] : null;
      const scripts = ws ? readScripts(path.join(root, ws, "package.json")) : rootScripts;
      if (!scripts) problems.push(`${rel}:${i + 1}: unknown workspace ${ws}`);
      else if (!(script in scripts)) problems.push(`${rel}:${i + 1}: npm script "${script}" not found in ${ws ?? "the root"} package.json`);
    }
  });
  return problems;
}

/** The documentation files to check. */
export function docFiles(root) {
  const out = [];
  const add = (p) => fs.existsSync(p) && out.push(p);
  add(path.join(root, "README.md"));
  const ls = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []);
  for (const e of ls(path.join(root, "docs"))) if (e.isFile() && e.name.endsWith(".md")) out.push(path.join(root, "docs", e.name));
  for (const top of ["apps", "packages"]) for (const e of ls(path.join(root, top))) if (e.isDirectory()) add(path.join(root, top, e.name, "README.md"));
  const walk = (d) => {
    for (const e of ls(d)) {
      const p = path.join(d, e.name);
      if (e.isDirectory() && e.name !== "node_modules") walk(p);
      else if (e.isFile() && e.name.endsWith(".md")) out.push(p);
    }
  };
  walk(path.join(root, "scripts"));
  return out.sort();
}

const samePath = (a, b) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
if (process.argv[1] && samePath(path.resolve(process.argv[1]), fileURLToPath(import.meta.url))) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const files = process.argv.length > 2 ? process.argv.slice(2).map((f) => path.resolve(f)) : docFiles(root);
  const problems = files.flatMap((f) => checkFile(f, root));
  if (problems.length) {
    console.error(`check-docs: ${problems.length} problem(s):\n  ` + problems.join("\n  "));
    process.exit(1);
  }
  console.log(`check-docs: ${files.length} file(s) OK (links, anchors, repository paths, npm scripts).`);
}
