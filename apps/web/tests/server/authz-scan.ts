import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * Static authorization coverage scan (Phase 9, Review Focus 3).
 *
 * - Server actions: every function exported from a file whose first statement
 *   is "use server" must call `runAction({ permission, … })` (non-empty
 *   permission) or `requirePermission` / `requireAnyPermission`, directly or
 *   through a function declared in the same file.
 * - Route handlers (`route.ts`): every exported HTTP method must call
 *   `requirePermission` / `requireAnyPermission`, or `getSessionUser` together
 *   with `assertPermission` / `assertAnyPermission` (dynamic per-report
 *   permission). Re-exports (`export { GET } from "./x"`) are followed.
 * - Inline "use server" directives inside function bodies are reported too,
 *   since they would escape the per-file scan.
 * The scan proves a gate is called, not that every code path reaches it.
 */

export type Finding = { file: string; name: string; kind: "action" | "route" | "inline-use-server" };

const HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

function listFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "generated" || e.name === "node_modules" ? [] : listFiles(p);
    return /\.(ts|tsx)$/.test(e.name) && !e.name.endsWith(".d.ts") ? [p] : [];
  });
}

function parse(file: string): ts.SourceFile {
  return ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

/** True when "use server" is among the leading directives (the directive prologue) of a file or function body. */
function hasUseServer(statements: readonly ts.Statement[]): boolean {
  for (const s of statements) {
    if (!ts.isExpressionStatement(s) || !ts.isStringLiteral(s.expression)) return false;
    if (s.expression.text === "use server") return true;
  }
  return false;
}

/** Gate functions and the only modules they may come from. */
const GATE_MODULES: Record<string, string> = {
  runAction: "@/server/action",
  requirePermission: "@/lib/rbac/guard",
  requireAnyPermission: "@/lib/rbac/guard",
  getSessionUser: "@/lib/rbac/guard",
  assertPermission: "@/lib/rbac/guard",
  assertAnyPermission: "@/lib/rbac/guard",
};

type Imports = { named: Map<string, string>; namespaces: Map<string, string> };

/** Local names bound to imports: `local → "module#imported"`, plus namespace imports. */
function importsOf(sf: ts.SourceFile): Imports {
  const named = new Map<string, string>();
  const namespaces = new Map<string, string>();
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier) || !s.importClause || s.importClause.isTypeOnly) continue;
    const mod = s.moduleSpecifier.text;
    const b = s.importClause.namedBindings;
    if (b && ts.isNamespaceImport(b)) namespaces.set(b.name.text, mod);
    if (b && ts.isNamedImports(b)) {
      for (const el of b.elements) if (!el.isTypeOnly) named.set(el.name.text, `${mod}#${(el.propertyName ?? el.name).text}`);
    }
  }
  return { named, namespaces };
}

/** The gate a call invokes (only when imported from its allowed module), else undefined. */
function gateOf(c: ts.CallExpression, imp: Imports): string | undefined {
  let mod: string | undefined;
  let name: string | undefined;
  if (ts.isIdentifier(c.expression)) {
    const target = imp.named.get(c.expression.text);
    if (target) [mod, name] = target.split("#");
  } else if (ts.isPropertyAccessExpression(c.expression) && ts.isIdentifier(c.expression.expression)) {
    mod = imp.namespaces.get(c.expression.expression.text);
    name = c.expression.name.text;
  }
  return name && mod && GATE_MODULES[name] === mod ? name : undefined;
}

type FnNode = ts.FunctionLikeDeclaration;

/** Top-level functions by name: declarations and `const x = async () => …` / function expressions. */
function localFunctions(sf: ts.SourceFile): Map<string, FnNode> {
  const out = new Map<string, FnNode>();
  for (const s of sf.statements) {
    if (ts.isFunctionDeclaration(s) && s.name) out.set(s.name.text, s);
    if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) {
          out.set(d.name.text, d.initializer);
        }
      }
    }
  }
  return out;
}

const hasExportModifier = (n: ts.Node) =>
  ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

/** Names exported by the file → local function (undefined when it is not a local function, e.g. destructured). */
function exportedNames(sf: ts.SourceFile, locals: Map<string, FnNode>): { name: string; fn?: FnNode; from?: string }[] {
  const out: { name: string; fn?: FnNode; from?: string }[] = [];
  for (const s of sf.statements) {
    const isDefault = ts.canHaveModifiers(s) && (ts.getModifiers(s) ?? []).some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
    // Default exports (named or anonymous, `export default expr`, `export =`) are always reported in "use server" files.
    if (isDefault || ts.isExportAssignment(s)) {
      out.push({ name: "default" });
      continue;
    }
    if (ts.isFunctionDeclaration(s) && s.name && hasExportModifier(s)) out.push({ name: s.name.text, fn: s });
    if (ts.isVariableStatement(s) && hasExportModifier(s)) {
      for (const d of s.declarationList.declarations) {
        if (ts.isIdentifier(d.name)) out.push({ name: d.name.text, fn: locals.get(d.name.text) });
        else if (ts.isObjectBindingPattern(d.name)) {
          for (const el of d.name.elements) if (ts.isIdentifier(el.name)) out.push({ name: el.name.text });
        }
      }
    }
    if (ts.isExportDeclaration(s) && s.exportClause && ts.isNamedExports(s.exportClause)) {
      const from = s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier) ? s.moduleSpecifier.text : undefined;
      for (const el of s.exportClause.elements) {
        const local = (el.propertyName ?? el.name).text;
        out.push({ name: el.name.text, fn: from || el.name.text === "default" ? undefined : locals.get(local), from: from ? `${from}#${local}` : undefined });
      }
    }
  }
  return out;
}

/** Calls reachable from `fn`, following direct calls to same-file functions. */
function calls(fn: FnNode, locals: Map<string, FnNode>, seen = new Set<FnNode>()): ts.CallExpression[] {
  if (seen.has(fn)) return [];
  seen.add(fn);
  const found: ts.CallExpression[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n)) {
      found.push(n);
      if (ts.isIdentifier(n.expression)) {
        const target = locals.get(n.expression.text);
        if (target) found.push(...calls(target, locals, seen));
      }
    }
    ts.forEachChild(n, visit);
  };
  if (fn.body) visit(fn.body);
  return found;
}

function hasPermissionProp(c: ts.CallExpression): boolean {
  const arg = c.arguments[0];
  if (!arg || !ts.isObjectLiteralExpression(arg)) return false;
  return arg.properties.some((p) => {
    if (!p.name || !ts.isIdentifier(p.name) || p.name.text !== "permission") return false;
    if (ts.isShorthandPropertyAssignment(p)) return true;
    if (!ts.isPropertyAssignment(p)) return false;
    const v = p.initializer;
    if (v.kind === ts.SyntaxKind.UndefinedKeyword || (ts.isIdentifier(v) && v.text === "undefined")) return false;
    if (ts.isArrayLiteralExpression(v) && v.elements.length === 0) return false;
    if (v.kind === ts.SyntaxKind.NullKeyword) return false;
    return true;
  });
}

function actionGated(fn: FnNode, locals: Map<string, FnNode>, imp: Imports): boolean {
  return calls(fn, locals).some((c) => {
    const name = gateOf(c, imp);
    return (name === "runAction" && hasPermissionProp(c)) || name === "requirePermission" || name === "requireAnyPermission";
  });
}

function routeGated(fn: FnNode, locals: Map<string, FnNode>, imp: Imports): boolean {
  const names = new Set(calls(fn, locals).map((c) => gateOf(c, imp)));
  if (names.has("requirePermission") || names.has("requireAnyPermission")) return true;
  return names.has("getSessionUser") && (names.has("assertPermission") || names.has("assertAnyPermission"));
}

function resolveRelative(fromFile: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null;
  const base = path.resolve(path.dirname(fromFile), spec);
  for (const c of [base + ".ts", base + ".tsx", path.join(base, "index.ts")]) if (fs.existsSync(c)) return c;
  return null;
}

function routeExportGated(file: string, name: string, depth = 0): boolean {
  if (depth > 5) return false;
  const sf = parse(file);
  const locals = localFunctions(sf);
  const exp = exportedNames(sf, locals).find((e) => e.name === name);
  if (!exp) return false;
  if (exp.from) {
    const [spec, local] = exp.from.split("#");
    const target = resolveRelative(file, spec);
    return !!target && routeExportGated(target, local, depth + 1);
  }
  return !!exp.fn && routeGated(exp.fn, locals, importsOf(sf));
}

/** Scans `srcDir` (normally apps/web/src); paths in findings are relative to it, with forward slashes. */
export function scanAuthz(srcDir: string): { findings: Finding[]; actionFiles: string[]; routeFiles: string[]; checked: number } {
  const rel = (f: string) => path.relative(srcDir, f).split(path.sep).join("/");
  const findings: Finding[] = [];
  const actionFiles: string[] = [];
  const routeFiles: string[] = [];
  let checked = 0;
  for (const file of listFiles(srcDir)) {
    const sf = parse(file);
    const locals = localFunctions(sf);
    if (hasUseServer(sf.statements)) {
      actionFiles.push(rel(file));
      const imp = importsOf(sf);
      for (const e of exportedNames(sf, locals)) {
        checked++;
        if (!e.fn || !actionGated(e.fn, locals, imp)) findings.push({ file: rel(file), name: e.name, kind: "action" });
      }
    } else {
      // Inline server actions ("use server" as the first statement of a function body).
      const visit = (n: ts.Node) => {
        if ((ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isMethodDeclaration(n)) && n.body && ts.isBlock(n.body)) {
          if (hasUseServer(n.body.statements)) {
            const name = (ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name ? n.name.getText(sf) : "(anonymous)";
            findings.push({ file: rel(file), name, kind: "inline-use-server" });
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    if (path.basename(file) === "route.ts" && rel(file).startsWith("app/")) {
      routeFiles.push(rel(file));
      for (const e of exportedNames(sf, locals)) {
        if (!HTTP_METHODS.has(e.name)) continue;
        checked++;
        if (!routeExportGated(file, e.name)) findings.push({ file: rel(file), name: e.name, kind: "route" });
      }
    }
  }
  return { findings, actionFiles, routeFiles, checked };
}
