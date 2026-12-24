/** Turn typed or LaTeX math into plain ASCII that mathjs can parse. */
export function normalizeMath(input: string): string {
  let s = input.trim();
  s = s.replace(/\$+/g, "");
  s = s.replace(/\\left|\\right|\\,|\\!|\\;|\\ /g, "");
  s = s.replace(/\\text\{([^{}]*)\}/g, " $1 ");
  for (let i = 0; i < 3; i++) {
    s = s.replace(/\\d?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "(($1)/($2))");
  }
  s = s
    .replace(/\\(leq|le)(?![a-z])/g, "<=")
    .replace(/\\(geq|ge)(?![a-z])/g, ">=")
    .replace(/\\(neq|ne)(?![a-z])/g, "!=")
    .replace(/\\lt(?![a-z])/g, "<")
    .replace(/\\gt(?![a-z])/g, ">")
    .replace(/\\(cdot|times)(?![a-z])/g, "*")
    .replace(/\\div(?![a-z])/g, "/");
  s = s
    .replace(/[≤⩽]/g, "<=")
    .replace(/[≥⩾]/g, ">=")
    .replace(/≠/g, "!=")
    .replace(/[−–—]/g, "-")
    .replace(/[×·]/g, "*")
    .replace(/÷/g, "/");
  s = s.replace(/=</g, "<=").replace(/=>/g, ">=").replace(/==/g, "=");
  s = s.replace(/\{/g, "(").replace(/\}/g, ")").replace(/\\/g, "");
  s = s.replace(/(\d),(?=\d{3}(\D|$))/g, "$1");
  return s.replace(/\s+/g, " ").trim();
}

/** Same, with spaces removed and lowercased: for string comparison and leak scans. */
export function compactMath(input: string): string {
  return normalizeMath(input).toLowerCase().replace(/\s+/g, "");
}

/** Read a plain number out of an answer like "$12.50", "3/4", "-2", "15 tickets", "40%". */
export function parseNumber(input: string): number | null {
  let s = normalizeMath(input).toLowerCase();
  s = s.replace(/^[a-z]\s*=\s*/, ""); // "x = 5"
  s = s.replace(/[$%]/g, "").trim();
  s = s.replace(/\s*[a-z][a-z .]*$/, ""); // trailing unit words
  if (!/^[-+]?[\d.]+(\s*\/\s*[-+]?[\d.]+)?$/.test(s) && !/^[-+]?\d+\s+\d+\s*\/\s*\d+$/.test(s)) return null;
  const mixed = s.match(/^([-+]?\d+)\s+(\d+)\s*\/\s*(\d+)$/);
  if (mixed) {
    const whole = Number(mixed[1]);
    const frac = Number(mixed[2]) / Number(mixed[3]);
    return whole < 0 || mixed[1].startsWith("-") ? whole - frac : whole + frac;
  }
  const parts = s.split("/").map((p) => Number(p.trim()));
  if (parts.some((p) => !Number.isFinite(p))) return null;
  const v = parts.length === 2 ? parts[0] / parts[1] : parts[0];
  return Number.isFinite(v) ? v : null;
}

export function numbersClose(a: number, b: number, tolerance?: number | null): boolean {
  const tol = tolerance ?? 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
  return Math.abs(a - b) <= tol + 1e-12;
}
