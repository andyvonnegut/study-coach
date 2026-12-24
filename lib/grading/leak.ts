import { compactMath, normalizeMath } from "./normalize";
import type { AnswerKey } from "./compare";

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function flipSimple(form: string): string | null {
  // "x<=3" -> "3>=x"
  const m = form.match(/^([a-z])(<=|>=|<|>)(-?[\d./]+)$/);
  if (!m) return null;
  const flipped = { "<": ">", ">": "<", "<=": ">=", ">=": "<=" }[m[2] as "<"];
  return `${m[3]}${flipped}${m[1]}`;
}

/**
 * Would showing this text hand the student the final answer? Used twice:
 * on author-written hints during verification, and on every tutor sentence
 * before it is streamed to the browser.
 */
export function leaksAnswer(text: string, key: AnswerKey, acceptedForms: string[]): boolean {
  const spaced = normalizeMath(text);
  const compact = spaced.toLowerCase().replace(/\s+/g, "");

  if (key.kind === "choice") {
    const id = esc(key.option_id);
    const near = new RegExp(
      `\\b(answer|correct|right|choose|pick|select|go with)\\b[^.?!]{0,40}(\\b|\\()${id}(\\b|\\))`,
    );
    const direct = new RegExp(`\\b(option|choice)\\s*\\(?${id}\\)?\\s+is\\s+(the\\s+)?(correct|right|answer)`, "i");
    const itIs = new RegExp(`\\b(it'?s|it is|is)\\s+\\(?${id}\\)?[.!]?\\s*$`);
    return near.test(spaced) || direct.test(spaced) || itIs.test(spaced);
  }

  if (key.kind === "numeric") {
    const forms = new Set<string>([String(key.value)]);
    if (Number.isInteger(key.value)) forms.add(key.value.toFixed(1));
    for (const f of acceptedForms) forms.add(normalizeMath(f));
    for (const f of forms) {
      if (!f) continue;
      const re = new RegExp(
        `(?:=|\\b(?:is|equals?|gets?|gives?|be|answer|makes?|of)\\b:?)\\s*\\$?\\s*${esc(f)}(?![\\d.,/]*\\d)(?!\\s*[a-z(*/+\\-^])`,
        "i",
      );
      if (re.test(spaced)) return true;
    }
    return false;
  }

  if (key.kind === "expression") {
    const forms = new Set<string>();
    for (const f of [key.expr, ...acceptedForms]) {
      const c = compactMath(f);
      if (c.length >= 3) forms.add(c);
      const flipped = flipSimple(c);
      if (flipped) forms.add(flipped);
    }
    const haystack = spaced.toLowerCase();
    for (const f of forms) {
      // same characters with any spacing, not glued to a longer number or term (2x <= 6, x <= 36)
      const flexible = [...f].map(esc).join("\\s*");
      const re = new RegExp(`(?<![0-9a-z.])${flexible}(?![0-9]|\\.[0-9])`);
      if (re.test(haystack)) return true;
    }
    return false;
  }

  if (key.kind === "text") {
    const c = compactMath(key.text);
    return c.length >= 6 && compact.includes(c);
  }

  return false; // graphs and tables cannot be leaked in a sentence of prose
}
