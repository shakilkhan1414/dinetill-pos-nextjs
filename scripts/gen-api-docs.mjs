#!/usr/bin/env node
/**
 * Generates docs/API.md from the source code (deterministic: same code ->
 * byte-identical output, no timestamps).
 *
 * - Server actions: every export of a file under apps/web/src whose first
 *   statement is "use server".
 * - Route handlers: every HTTP method exported by apps/web/src/app/**\/route.ts
 *   (including `export { GET } from "..."` re-exports).
 * - Permissions are read from the code: `runAction({ permission })`,
 *   `requirePermission(...)`, `requireAnyPermission(...)`,
 *   `assertPermission(user, ...)`, `getSessionUser()` (signed in), following
 *   calls to functions declared in the same file. Constants are resolved.
 * - Reports served by /api/reports/<slug> are read from apps/web/src/server/reports.
 *
 * An export whose access cannot be determined and that is not described in
 * ACCESS_NOTES below makes the script fail, so new endpoints get documented.
 *
 *   node scripts/gen-api-docs.mjs          write docs/API.md
 *   node scripts/gen-api-docs.mjs --check  exit 1 if docs/API.md is out of date
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const HTTP_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

/**
 * Hand-written access notes for endpoints whose gate is not a permission
 * call the scanner can read. Key: "<path relative to apps/web/src>#<export>".
 */
export const ACCESS_NOTES = {
  "app/(auth)/login/actions.ts#loginAction": {
    access: "public",
    note: "Sign-in form. Throttled per username and per IP address; a locked account gets the same generic error.",
  },
  "lib/auth/actions.ts#signOutAction": { access: "public", note: "Ends the current session (if any) and redirects to /login." },
  "app/api/auth/[...nextauth]/route.ts#GET": { access: "public", note: "Auth.js session/CSRF endpoints used by the sign-in form. Not for direct use." },
  "app/api/auth/[...nextauth]/route.ts#POST": { access: "public", note: "Auth.js sign-in/sign-out endpoints used by the app. Not for direct use." },
  "app/api/health/route.ts#GET": {
    access: "public",
    note: "Monitoring probe. 200 `{ ok: true, version, db: \"up\", time }` or 503 `{ ok: false, version, db: \"down\", time }`. Never returns error details.",
  },
  "app/media/[...path]/route.ts#GET": {
    access: "public",
    note: "Product/category images are public. Expense receipts (`/media/receipts/...`) need `expenses.manage` and an expense of the user's own branch, otherwise 404.",
  },
};

const posix = (p) => p.split(path.sep).join("/");
/** Locale-independent string order, so the output is identical on every machine. */
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function listFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => cmp(a.name, b.name))
    .flatMap((e) => {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) return e.name === "generated" || e.name === "node_modules" ? [] : listFiles(p);
      return /\.(ts|tsx)$/.test(e.name) && !e.name.endsWith(".d.ts") ? [p] : [];
    });
}

function parse(file) {
  return ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

const isUseServer = (s) => !!s && ts.isExpressionStatement(s) && ts.isStringLiteral(s.expression) && s.expression.text === "use server";
const hasExport = (n) => ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
const oneLine = (s) => s.replace(/\s+/g, " ").trim();

/** Text of the /** *\/ comment right before a node, without the stars. */
function jsDoc(node, sf) {
  const ranges = ts.getLeadingCommentRanges(sf.text, node.getFullStart()) ?? [];
  const doc = [...ranges].reverse().find((r) => sf.text.slice(r.pos, r.pos + 3) === "/**");
  if (!doc) return "";
  return sf.text
    .slice(doc.pos + 3, doc.end - 2)
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*\* ?/, ""))
    .join("\n")
    .trim();
}

/** Top-level `const X = ...` initialisers and local functions of a file. */
function fileScope(sf) {
  const consts = new Map();
  const fns = new Map();
  for (const s of sf.statements) {
    if (ts.isFunctionDeclaration(s) && s.name) fns.set(s.name.text, s);
    if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue;
        if (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer)) fns.set(d.name.text, d.initializer);
        else consts.set(d.name.text, d.initializer);
      }
    }
  }
  return { consts, fns };
}

const unwrap = (e) => {
  while (e && (ts.isAsExpression(e) || ts.isParenthesizedExpression(e) || ts.isSatisfiesExpression?.(e) || ts.isTypeAssertionExpression?.(e))) e = e.expression;
  return e;
};

/** Expression -> { kind: "perm" | "choice", keys: [...] } | { kind: "dynamic", text } */
function resolvePermission(expr, scope, depth = 0) {
  const e = unwrap(expr);
  if (!e) return null;
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return { kind: "perm", keys: [e.text] };
  if (ts.isArrayLiteralExpression(e)) {
    const keys = [];
    for (const el of e.elements) {
      const r = resolvePermission(el, scope, depth + 1);
      if (!r || r.kind !== "perm") return { kind: "dynamic", text: oneLine(e.getText()) };
      keys.push(...r.keys);
    }
    return { kind: "perm", keys };
  }
  if (ts.isIdentifier(e) && scope.consts.has(e.text) && depth < 5) return resolvePermission(scope.consts.get(e.text), scope, depth + 1);
  // permissionFor(input): a same-file function returning one of several literals.
  if (ts.isCallExpression(e) && ts.isIdentifier(e.expression) && scope.fns.has(e.expression.text) && depth < 5) {
    const keys = [];
    const walk = (n) => {
      if (ts.isReturnStatement(n) && n.expression) {
        const r = resolvePermission(n.expression, scope, depth + 1);
        if (r && r.kind === "perm") keys.push(...r.keys);
      }
      ts.forEachChild(n, walk);
    };
    walk(scope.fns.get(e.expression.text));
    if (keys.length) return { kind: "choice", keys: [...new Set(keys)] };
  }
  return { kind: "dynamic", text: oneLine(e.getText()) };
}

/** Permission gates reachable from a function body (same-file calls followed). */
function findGates(fnNode, scope, seen = new Set()) {
  const gates = [];
  const visit = (n) => {
    if (ts.isPropertyAssignment(n) && n.name.getText() === "permission" && ts.isObjectLiteralExpression(n.parent)) {
      const call = n.parent.parent;
      if (call && ts.isCallExpression(call) && call.expression.getText() === "runAction") gates.push({ via: "runAction", ...resolvePermission(n.initializer, scope) });
    }
    if (ts.isCallExpression(n)) {
      const callee = n.expression.getText();
      if ((callee === "requirePermission" || callee === "requireAnyPermission") && n.arguments[0]) {
        gates.push({ via: callee, ...resolvePermission(n.arguments[0], scope) });
      } else if ((callee === "assertPermission" || callee === "assertAnyPermission") && n.arguments[1]) {
        gates.push({ via: callee, ...resolvePermission(n.arguments[1], scope) });
      } else if (callee === "getSessionUser") {
        gates.push({ via: callee, kind: "session" });
      } else if (ts.isIdentifier(n.expression) && scope.fns.has(callee) && !seen.has(callee)) {
        seen.add(callee);
        gates.push(...findGates(scope.fns.get(callee), scope, seen));
      }
    }
    ts.forEachChild(n, visit);
  };
  if (fnNode.body) visit(fnNode.body);
  return gates;
}

/** Human-readable access text from the gates found. */
function describeAccess(gates) {
  const perms = gates.filter((g) => g.kind === "perm");
  const dynamic = gates.filter((g) => g.kind === "dynamic");
  if (perms.length) {
    // The first gate is the one checked first (the outer runAction / require call).
    const first = perms[0];
    const text = first.keys.length > 1 ? `any of ${first.keys.map((k) => `\`${k}\``).join(", ")}` : `\`${first.keys[0]}\``;
    const extra = [...new Set(perms.slice(1).flatMap((g) => g.keys))].filter((k) => !first.keys.includes(k));
    return extra.length ? `${text} (+ ${extra.map((k) => `\`${k}\``).join(", ")} for some inputs)` : text;
  }
  const choice = gates.find((g) => g.kind === "choice");
  if (choice) return `depends on the input: one of ${choice.keys.map((k) => "\`" + k + "\`").join(", ")}`;
  if (dynamic.some((g) => g.via.startsWith("assert"))) return "signed in + the report's own permission (see [Reports](#reports))";
  if (dynamic.length) return `signed in + a permission computed at run time (\`${dynamic[0].text}\`)`;
  if (gates.some((g) => g.kind === "session")) return "any signed-in user";
  return null;
}

function renderAccess(key, gates) {
  const note = ACCESS_NOTES[key];
  const found = describeAccess(gates);
  if (note) return { access: note.access === "public" ? "public (no sign-in)" : note.access, note: note.note };
  return { access: found, note: "" };
}

/** "/admin/categories" from "app/(admin)/admin/categories/actions.ts"; "/api/x" from route files. */
function urlFor(relFromSrc) {
  const parts = posix(relFromSrc).split("/");
  if (parts[0] !== "app") return null;
  const segs = parts.slice(1, -1).filter((s) => !(s.startsWith("(") && s.endsWith(")")));
  return "/" + segs.join("/");
}

function signature(fn, sf) {
  const params = fn.parameters.map((p) => oneLine(p.getText(sf))).join(", ");
  let returns = fn.type ? oneLine(fn.type.getText(sf)) : "";
  const m = /^Promise<(.*)>$/.exec(returns);
  if (m) returns = m[1];
  return { params, returns };
}

/** Scans the app; returns { actions: [...], routes: [...], reports: [...], permissions, roles, problems }. */
export function scan(webDir) {
  const src = path.join(webDir, "src");
  const files = listFiles(src);
  const actions = [];
  const routes = [];
  const problems = [];

  for (const file of files) {
    const rel = posix(path.relative(src, file));
    const sf = parse(file);
    const scope = fileScope(sf);
    const isRoute = /(^|\/)route\.tsx?$/.test(rel) && rel.startsWith("app/");
    const serverFile = isUseServer(sf.statements[0]);
    if (!isRoute && !serverFile) continue;

    for (const s of sf.statements) {
      const entries = [];
      if (ts.isFunctionDeclaration(s) && s.name && hasExport(s)) entries.push({ name: s.name.text, fn: s, docNode: s });
      if (ts.isVariableStatement(s) && hasExport(s)) {
        for (const d of s.declarationList.declarations) {
          if (ts.isIdentifier(d.name) && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) {
            entries.push({ name: d.name.text, fn: d.initializer, docNode: s });
          } else if (ts.isObjectBindingPattern(d.name)) {
            for (const el of d.name.elements) entries.push({ name: el.name.getText(sf), fn: null, docNode: s, boundFrom: oneLine(d.initializer?.getText(sf) ?? "") });
          } else if (ts.isIdentifier(d.name)) {
            entries.push({ name: d.name.text, fn: null, docNode: s });
          }
        }
      }
      if (ts.isExportDeclaration(s) && s.exportClause && ts.isNamedExports(s.exportClause)) {
        const from = s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier) ? s.moduleSpecifier.text : null;
        for (const el of s.exportClause.elements) entries.push({ name: el.name.text, fn: null, docNode: s, reexportFrom: from });
      }

      for (const ent of entries) {
        if (isRoute && !HTTP_METHODS.includes(ent.name)) continue;
        if (!isRoute && ent.fn === null && !ent.reexportFrom) continue; // types/consts are not callable actions
        const key = `${rel}#${ent.name}`;
        let gates = ent.fn ? findGates(ent.fn, scope) : [];
        let doc = jsDoc(ent.docNode, sf);
        let sig = ent.fn ? signature(ent.fn, sf) : { params: "", returns: "" };
        let sameAs = "";
        if (ent.reexportFrom) {
          // Follow `export { GET } from "../../[slug]/route"`.
          const target = [".ts", ".tsx"].map((x) => path.resolve(path.dirname(file), ent.reexportFrom + x)).find((p) => fs.existsSync(p));
          if (target) {
            const tsf = parse(target);
            const tscope = fileScope(tsf);
            const tfn = tscope.fns.get(ent.name);
            if (tfn) {
              gates = findGates(tfn, tscope);
              sig = signature(tfn, tsf);
              const tnode = tsf.statements.find((st) => ts.isFunctionDeclaration(st) && st.name?.text === ent.name);
              sameAs = urlFor(posix(path.relative(src, target))) ?? "";
              if (!doc && tnode) doc = jsDoc(tnode, tsf);
            }
          }
        }
        const { access, note } = renderAccess(key, gates);
        if (!access) problems.push(`${key}: no permission check found and no entry in ACCESS_NOTES (scripts/gen-api-docs.mjs)`);
        const item = { file: rel, name: ent.name, access: access ?? "UNKNOWN", note, doc, ...sig, sameAs };
        if (isRoute) routes.push({ ...item, method: ent.name, path: urlFor(rel) });
        else actions.push({ ...item, page: urlFor(rel) });
      }
    }
  }
  return { actions, routes, reports: scanReports(src), ...scanPermissions(src), problems };
}

/** slug/title/permission of every report definition (object literals and timeReport(...) calls). */
function scanReports(src) {
  const dir = path.join(src, "server", "reports");
  const out = [];
  for (const file of listFiles(dir)) {
    const sf = parse(file);
    const factories = new Map(); // function name -> permission literal in its returned object
    const visitFactories = (n) => {
      if (ts.isFunctionDeclaration(n) && n.name) {
        let perm = null;
        const find = (m) => {
          if (ts.isPropertyAssignment(m) && m.name.getText() === "permission" && ts.isStringLiteral(unwrap(m.initializer))) perm = unwrap(m.initializer).text;
          ts.forEachChild(m, find);
        };
        find(n);
        if (perm) factories.set(n.name.text, perm);
      }
      ts.forEachChild(n, visitFactories);
    };
    visitFactories(sf);
    const visit = (n) => {
      if (ts.isObjectLiteralExpression(n)) {
        const prop = (k) => n.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText() === k);
        const slug = prop("slug");
        const perm = prop("permission");
        const title = prop("title");
        if (slug && perm && ts.isStringLiteral(unwrap(slug.initializer)) && ts.isStringLiteral(unwrap(perm.initializer))) {
          out.push({ slug: unwrap(slug.initializer).text, title: title && ts.isStringLiteral(unwrap(title.initializer)) ? unwrap(title.initializer).text : "", permission: unwrap(perm.initializer).text });
        }
      }
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && factories.has(n.expression.text)) {
        const [a, b] = n.arguments;
        if (a && ts.isStringLiteral(a)) out.push({ slug: a.text, title: b && ts.isStringLiteral(b) ? b.text : "", permission: factories.get(n.expression.text) });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  const bySlug = new Map(out.map((r) => [r.slug, r]));
  return [...bySlug.values()].sort((a, b) => cmp(a.slug, b.slug));
}

/** PERMISSIONS and ROLE_PERMISSIONS from lib/rbac/permissions.ts. */
function scanPermissions(src) {
  const sf = parse(path.join(src, "lib", "rbac", "permissions.ts"));
  const { consts } = fileScope(sf);
  const strings = (e) => {
    e = unwrap(e);
    if (!e || !ts.isArrayLiteralExpression(e)) return [];
    return e.elements.flatMap((el) => {
      if (ts.isSpreadElement(el) && ts.isIdentifier(el.expression)) return strings(consts.get(el.expression.text));
      return ts.isStringLiteral(el) ? [el.text] : [];
    });
  };
  const permissions = strings(consts.get("PERMISSIONS"));
  const roles = {};
  const rp = unwrap(consts.get("ROLE_PERMISSIONS"));
  if (rp && ts.isObjectLiteralExpression(rp)) {
    for (const p of rp.properties) if (ts.isPropertyAssignment(p)) roles[p.name.getText(sf)] = strings(p.initializer);
  }
  return { permissions, roles };
}

const cell = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
const code = (s) => (s ? "`" + cell(s).replace(/`/g, "'") + "`" : "");
const firstSentence = (doc) => {
  const flat = oneLine(doc);
  const m = /^(.+?[.!?])(\s|$)/.exec(flat);
  return m ? m[1] : flat;
};

export function render(model) {
  const roleNames = Object.keys(model.roles);
  const L = [];
  L.push("# Momobucks POS - API reference");
  L.push("");
  L.push("> **Generated file.** Written by `scripts/gen-api-docs.mjs` from the source code; do not edit by hand.");
  L.push("> After adding or changing a server action or route handler run `npm run docs:api` (`npm run check:docs` fails while this file is out of date).");
  L.push("");
  L.push("Momobucks is a Next.js app. The browser talks to the server in two ways:");
  L.push("");
  L.push("- **Route handlers** - plain HTTP endpoints under `/api` and `/media` (reports, exports, health check, images). They answer JSON (or a file) and use HTTP status codes.");
  L.push("- **Server actions** - functions the app's own pages call through Next.js (a `POST` to the page URL with a `Next-Action` header). They are internal to the app: there is no stable public URL for them, and their ids change with every build. They are listed so a developer can see what each screen can do and which permission guards it.");
  L.push("");
  L.push("Every endpoint checks the session and permission **on the server**, on every call (hiding a button is only cosmetic). A user's permissions come from their role (Admin > Roles); the default roles are shown in [Permissions](#permissions). All data is scoped to the signed-in user's branch.");
  L.push("");
  L.push("## Errors");
  L.push("");
  L.push("**Route handlers** answer `{ \"error\": \"<message for people>\" }` with:");
  L.push("");
  L.push("| Status | Meaning |");
  L.push("| --- | --- |");
  L.push("| 400 | Invalid request (bad parameter, unknown format, invalid date range, business rule) |");
  L.push("| 401 | Not signed in (`Please sign in.`) |");
  L.push("| 403 | Signed in but the role lacks the permission |");
  L.push("| 404 | Unknown report / file, or a file of another branch |");
  L.push("| 409 | Already exists (unique value taken) |");
  L.push("| 500 | Unexpected error; details are only in the server log, never in the response |");
  L.push("| 503 | `/api/health` only: the database is unreachable |");
  L.push("");
  L.push("**Server actions** never throw to the page. They return `ActionResult<T>`:");
  L.push("");
  L.push("```ts");
  L.push("type ActionResult<T> =");
  L.push("  | { ok: true; data: T }");
  L.push("  | { ok: false; error: string; fieldErrors?: Record<string, string> };");
  L.push("```");
  L.push("");
  L.push("`error` is safe to show to the user: `Please check the highlighted fields.` (validation, with `fieldErrors` per field), the not-allowed message (no session or missing permission), a business-rule message (for example `Not enough cash in the drawer`), `Already exists`, or a generic message for unexpected errors (details only in the server log). Actions that change money or stock take an idempotency key, so a retried request returns the first result instead of acting twice.");
  L.push("");

  L.push("## Route handlers");
  L.push("");
  L.push("| Method | Path | Access | Summary |");
  L.push("| --- | --- | --- | --- |");
  const routes = [...model.routes].sort((a, b) => cmp(a.path, b.path) || HTTP_METHODS.indexOf(a.method) - HTTP_METHODS.indexOf(b.method));
  for (const r of routes) {
    const summary = r.note || (r.sameAs ? `Same handler as \`${r.sameAs}\`, under a path the static report routes cannot shadow.` : firstSentence(r.doc));
    L.push(`| ${r.method} | ${code(r.path)} | ${cell(r.access)} | ${cell(summary)} |`);
  }
  L.push("");
  for (const r of routes) {
    if (!r.doc) continue;
    L.push(`### ${r.method} ${r.path}`);
    L.push("");
    L.push(`Source: \`apps/web/src/${r.file}\` - access: ${r.access}`);
    L.push("");
    L.push("```text");
    L.push(r.doc);
    L.push("```");
    L.push("");
  }

  L.push("## Reports");
  L.push("");
  L.push("Served by `GET /api/reports/<slug>` (JSON, or a file with `format=csv|xlsx|pdf`) and `GET /api/reports/export/<slug>`. The permission is checked per report:");
  L.push("");
  L.push("| Slug | Title | Permission |");
  L.push("| --- | --- | --- |");
  for (const r of model.reports) L.push(`| ${code(r.slug)} | ${cell(r.title)} | ${code(r.permission)} |`);
  L.push("");
  L.push("`/api/reports/momo-sales`, `/api/reports/expenses`, `/api/reports/employee-performance` and `/api/reports/audit` are separate routes (see the table above) that take precedence over the `[slug]` route.");
  L.push("");

  L.push("## Server actions");
  L.push("");
  const byFile = new Map();
  for (const a of model.actions) {
    if (!byFile.has(a.file)) byFile.set(a.file, []);
    byFile.get(a.file).push(a);
  }
  for (const file of [...byFile.keys()].sort(cmp)) {
    const list = byFile.get(file);
    const page = list[0].page;
    L.push(`### ${page ? `${page} ` : ""}(\`apps/web/src/${file}\`)`);
    L.push("");
    L.push("| Action | Access | Input | Returns |");
    L.push("| --- | --- | --- | --- |");
    for (const a of list) L.push(`| ${code(a.name)} | ${cell(a.access)} | ${code(a.params)} | ${code(a.returns)} |`);
    const docs = list.filter((a) => a.doc || a.note);
    if (docs.length) {
      L.push("");
      for (const a of docs) L.push(`- \`${a.name}\`: ${cell(oneLine(a.note || a.doc))}`);
    }
    L.push("");
  }

  L.push("## Permissions");
  L.push("");
  L.push(`Default grants of the built-in roles (custom roles can combine any of them in Admin > Roles). x = granted.`);
  L.push("");
  L.push(`| Permission | ${roleNames.join(" | ")} |`);
  L.push(`| --- | ${roleNames.map(() => ":---:").join(" | ")} |`);
  for (const p of model.permissions) L.push(`| \`${p}\` | ${roleNames.map((r) => (model.roles[r].includes(p) ? "x" : "")).join(" | ")} |`);
  L.push("");
  return L.join("\n");
}

export function generate(repoRoot) {
  const model = scan(path.join(repoRoot, "apps", "web"));
  return { model, markdown: render(model) };
}

const samePath = (a, b) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
if (process.argv[1] && samePath(path.resolve(process.argv[1]), fileURLToPath(import.meta.url))) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const out = path.join(root, "docs", "API.md");
  const { model, markdown } = generate(root);
  if (model.problems.length) {
    console.error("gen-api-docs: cannot document these exports:\n  " + model.problems.join("\n  "));
    process.exit(1);
  }
  if (process.argv.includes("--check")) {
    const current = fs.existsSync(out) ? fs.readFileSync(out, "utf8").replace(/\r\n/g, "\n") : "";
    if (current !== markdown) {
      console.error("docs/API.md is out of date: run npm run docs:api");
      process.exit(1);
    }
    console.log(`docs/API.md is up to date (${model.routes.length} route handlers, ${model.actions.length} server actions, ${model.reports.length} reports).`);
  } else {
    fs.writeFileSync(out, markdown);
    console.log(`Wrote docs/API.md (${model.routes.length} route handlers, ${model.actions.length} server actions, ${model.reports.length} reports).`);
  }
}
