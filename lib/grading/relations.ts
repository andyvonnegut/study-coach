import { parse, type EvalFunction, type MathNode } from "mathjs";
import { normalizeMath } from "./normalize";

/**
 * Equivalence of equations and inequalities, decided by behaviour rather than
 * by string shape: "n <= 3", "3 >= n" and "2n + 1 <= 7" all describe the same
 * set of numbers, so they are equal. We sample the truth of each statement at
 * many points, including points found exactly on every boundary so that
 * "<" versus "<=" is always noticed.
 */

type Op = "<" | "<=" | ">" | ">=" | "=" | "!=";
type Scope = Record<string, number>;
type Comparison = { left: EvalFunction; right: EvalFunction; op: Op };
type Part = { comparisons: Comparison[] };
export type Relation = { parts: Part[]; joins: ("and" | "or")[]; vars: string[]; equationOnly: boolean };

const TOL = 1e-9;
const KNOWN = new Set(["pi", "sqrt", "abs", "min", "max", "floor", "ceil", "round"]);

export function isRelation(input: string): boolean {
  return /(<=|>=|!=|<|>|=)/.test(normalizeMath(input));
}

function collectVars(node: MathNode, into: Set<string>) {
  node.traverse((n, _path, parent) => {
    const sym = n as unknown as { isSymbolNode?: boolean; name: string };
    const par = parent as unknown as { isFunctionNode?: boolean; fn?: unknown } | null;
    if (sym.isSymbolNode && !KNOWN.has(sym.name) && !(par?.isFunctionNode && par.fn === n)) {
      into.add(sym.name);
    }
  });
}

/** |x - 2| is not mathjs syntax; rewrite bars as abs(). Handles non-nested bars. */
function rewriteAbsBars(s: string): string {
  return s.replace(/\|([^|]+)\|/g, "abs($1)");
}

export function parseRelation(input: string): Relation | null {
  const text = rewriteAbsBars(normalizeMath(input));
  if (!text) return null;
  const pieces = text.split(/\s+(or|and)\s+/i);
  const parts: Part[] = [];
  const joins: ("and" | "or")[] = [];
  const vars = new Set<string>();
  let sawInequality = false;
  let sawEquation = false;
  try {
    for (let i = 0; i < pieces.length; i++) {
      if (i % 2 === 1) {
        joins.push(pieces[i].toLowerCase() as "and" | "or");
        continue;
      }
      const tokens = pieces[i].split(/(<=|>=|!=|<|>|=)/);
      if (tokens.length < 3 || tokens.length % 2 === 0) return null;
      const comparisons: Comparison[] = [];
      for (let k = 1; k < tokens.length; k += 2) {
        const leftText = tokens[k - 1].trim();
        const rightText = tokens[k + 1].trim();
        if (!leftText || !rightText) return null;
        const leftNode = parse(leftText);
        const rightNode = parse(rightText);
        collectVars(leftNode, vars);
        collectVars(rightNode, vars);
        const op = tokens[k] as Op;
        if (op === "=") sawEquation = true;
        else sawInequality = true;
        comparisons.push({ left: leftNode.compile(), right: rightNode.compile(), op });
      }
      parts.push({ comparisons });
    }
  } catch {
    return null;
  }
  if (parts.length === 0) return null;
  return { parts, joins, vars: [...vars].sort(), equationOnly: sawEquation && !sawInequality };
}

function compare(c: Comparison, scope: Scope, tol: number): boolean | null {
  let d: number;
  try {
    d = Number(c.left.evaluate({ ...scope })) - Number(c.right.evaluate({ ...scope }));
  } catch {
    return null;
  }
  if (!Number.isFinite(d)) return null;
  const equal = tol === 0 ? d === 0 : Math.abs(d) < tol;
  switch (c.op) {
    case "<": return !equal && d < 0;
    case "<=": return equal || d < 0;
    case ">": return !equal && d > 0;
    case ">=": return equal || d > 0;
    case "=": return equal;
    case "!=": return !equal;
  }
}

export function evaluateRelation(r: Relation, scope: Scope, tol = TOL): boolean | null {
  let acc: boolean | null = null;
  for (let i = 0; i < r.parts.length; i++) {
    let value: boolean | null = true;
    for (const c of r.parts[i].comparisons) {
      const v = compare(c, scope, tol);
      if (v === null) return null;
      value = value && v;
    }
    if (i === 0) acc = value;
    else acc = r.joins[i - 1] === "and" ? Boolean(acc) && Boolean(value) : Boolean(acc) || Boolean(value);
  }
  return acc;
}

type Truth = (scope: Scope, tol?: number) => boolean | null;

function withRenamedVars(r: Relation, names: string[]): Truth {
  // r.vars[i] is fed from names[i]
  return (scope, tol) => {
    const inner: Scope = {};
    r.vars.forEach((v, i) => (inner[v] = scope[names[i]]));
    return evaluateRelation(r, inner, tol);
  };
}

/** Words mean prose ("x is at most 3"), which only a model can judge. */
export function looksLikeProse(text: string): boolean {
  return /[a-z]{2,}/i.test(normalizeMath(text).replace(/\b(or|and|sqrt|abs|pi)\b/gi, ""));
}

function bisect(f: (t: number) => boolean | null, lo: number, hi: number): number {
  const fLo = f(lo);
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) === fLo) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function sampleAxis(): number[] {
  const xs: number[] = [];
  for (let x = -40; x <= 40; x += 0.25) xs.push(x);
  return xs;
}

/** For equations: both sides differ by a constant non-zero factor (same solution set). */
function equationsEquivalent(a: Relation, b: Relation, names: string[]): boolean | null {
  if (a.parts.length !== 1 || b.parts.length !== 1) return null;
  if (a.parts[0].comparisons.length !== 1 || b.parts[0].comparisons.length !== 1) return null;
  const diff = (r: Relation) => (scope: Scope) => {
    const inner: Scope = {};
    r.vars.forEach((v, i) => (inner[v] = scope[names[i]]));
    const c = r.parts[0].comparisons[0];
    return Number(c.left.evaluate({ ...inner })) - Number(c.right.evaluate({ ...inner }));
  };
  const fa = diff(a);
  const fb = diff(b);
  const points = [-7.3, -2.1, -0.4, 0.9, 1.7, 3.2, 5.6, 11.4];
  let ratio: number | null = null;
  try {
    for (let i = 0; i < points.length; i++) {
      const scope: Scope = {};
      names.forEach((n, k) => (scope[n] = points[(i + k * 3) % points.length] + k * 0.37));
      const va = fa(scope);
      const vb = fb(scope);
      if (!Number.isFinite(va) || !Number.isFinite(vb)) return null;
      const zeroA = Math.abs(va) < TOL;
      const zeroB = Math.abs(vb) < TOL;
      if (zeroA !== zeroB) return false;
      if (zeroA) continue;
      const r = vb / va;
      if (ratio === null) ratio = r;
      else if (Math.abs(r - ratio) > 1e-6 * Math.max(1, Math.abs(ratio))) return false;
    }
  } catch {
    return null;
  }
  return true;
}

/**
 * true / false when we can tell, null when either side will not parse
 * (the caller then falls back to a model judgement).
 */
export function relationsEquivalent(aText: string, bText: string): boolean | null {
  if (looksLikeProse(aText) || looksLikeProse(bText)) return null;
  const a = parseRelation(aText);
  const b = parseRelation(bText);
  if (!a || !b) return null;
  if (a.vars.length !== b.vars.length) return false;
  if (a.vars.length > 2) return null;
  // Same letters required, except a lone variable may be renamed (x vs n).
  if (a.vars.length === 2 && a.vars.join() !== b.vars.join()) return false;
  const names = a.vars.length === 1 ? ["v"] : a.vars;

  if (a.equationOnly !== b.equationOnly) return false;
  if (a.equationOnly) return equationsEquivalent(a, b, names);

  const fa = withRenamedVars(a, names);
  const fb = withRenamedVars(b, names);

  if (names.length === 0) return fa({}) === fb({});

  if (names.length === 1) {
    const at = (f: Truth, tol?: number) => (x: number) => f({ [names[0]]: x }, tol);
    const xs = sampleAxis();
    const extra: number[] = [];
    for (const f of [fa, fb]) {
      for (let i = 0; i + 1 < xs.length; i++) {
        if (at(f)(xs[i]) !== at(f)(xs[i + 1])) {
          // exact comparison while bisecting, so the edge lands on the true boundary
          const edge = bisect(at(f, 0), xs[i], xs[i + 1]);
          extra.push(edge, edge - 1e-4, edge + 1e-4);
        }
      }
    }
    for (const x of [...xs, ...extra]) {
      if (at(fa)(x) !== at(fb)(x)) return false;
    }
    return true;
  }

  // two variables: grid plus points exactly on each boundary
  const grid: number[] = [];
  for (let v = -9.5; v <= 9.5; v += 1) grid.push(v);
  const cols = [-7.5, -4, -1.5, 0, 0.5, 2, 3.5, 6, 8.5];
  for (const x of cols) {
    const col = (f: Truth, tol?: number) => (y: number) => f({ [names[0]]: x, [names[1]]: y }, tol);
    const ys = [...grid];
    for (const f of [fa, fb]) {
      for (let i = 0; i + 1 < grid.length; i++) {
        if (col(f)(grid[i]) !== col(f)(grid[i + 1])) {
          const edge = bisect(col(f, 0), grid[i], grid[i + 1]);
          ys.push(edge, edge - 1e-4, edge + 1e-4);
        }
      }
    }
    for (const y of ys) if (col(fa)(y) !== col(fb)(y)) return false;
  }
  // vertical boundaries (x < 2) need a sweep along x as well
  for (const y of [-3.3, 0.7, 4.1]) {
    const row = (f: Truth, tol?: number) => (x: number) => f({ [names[0]]: x, [names[1]]: y }, tol);
    const xs = [...grid];
    for (const f of [fa, fb]) {
      for (let i = 0; i + 1 < grid.length; i++) {
        if (row(f)(grid[i]) !== row(f)(grid[i + 1])) {
          const edge = bisect(row(f, 0), grid[i], grid[i + 1]);
          xs.push(edge, edge - 1e-4, edge + 1e-4);
        }
      }
    }
    for (const x of xs) if (row(fa)(x) !== row(fb)(x)) return false;
  }
  return true;
}

/** Plain expressions (no relation sign): equal if they agree at sample points. */
export function expressionsEquivalent(aText: string, bText: string): boolean | null {
  try {
    const an = parse(rewriteAbsBars(normalizeMath(aText)));
    const bn = parse(rewriteAbsBars(normalizeMath(bText)));
    const av = new Set<string>();
    const bv = new Set<string>();
    collectVars(an, av);
    collectVars(bn, bv);
    const aVars = [...av].sort();
    const bVars = [...bv].sort();
    if (aVars.join() !== bVars.join()) return false;
    const ac = an.compile();
    const bc = bn.compile();
    const points = [-3.7, -1.3, 0.6, 1.9, 2.8, 4.4, 7.1];
    let compared = 0;
    for (let i = 0; i < points.length; i++) {
      const scope: Scope = {};
      aVars.forEach((v, k) => (scope[v] = points[(i + k * 2) % points.length] + k * 0.41));
      const x = Number(ac.evaluate({ ...scope }));
      const y = Number(bc.evaluate({ ...scope }));
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      compared++;
      if (Math.abs(x - y) > 1e-6 * Math.max(1, Math.abs(x), Math.abs(y))) return false;
    }
    return compared > 0 ? true : null;
  } catch {
    return null;
  }
}

/** One entry point for "are these two typed answers the same maths?". */
export function mathEquivalent(keyText: string, responseText: string): boolean | null {
  if (looksLikeProse(keyText) || looksLikeProse(responseText)) return null;
  const keyRel = isRelation(keyText);
  const respRel = isRelation(responseText);
  if (keyRel && respRel) return relationsEquivalent(keyText, responseText);
  if (keyRel && !respRel) {
    // key "x = 5", response "5"
    const m = normalizeMath(keyText).match(/^\s*[a-zA-Z]\s*=\s*([^=<>!]+)$/);
    if (m) return expressionsEquivalent(m[1], responseText);
    return false;
  }
  if (!keyRel && respRel) {
    const m = normalizeMath(responseText).match(/^\s*[a-zA-Z]\s*=\s*([^=<>!]+)$/);
    if (m) return expressionsEquivalent(keyText, m[1]);
    return false;
  }
  return expressionsEquivalent(keyText, responseText);
}
