/**
 * Turning what the tutor wrote (Markdown with LaTeX) into words a voice can
 * say. Nothing here touches the browser, so it can all be tested.
 */

const DOLLAR = "\uE000"; // stands in for an escaped dollar sign (\$) while the maths is found
const KEPT = "\uE001"; // marks a piece of \text{...} that is set aside until the maths is in words

/** A sign written on its own is named, not read as part of a sentence. */
const SIGNS: [RegExp, string][] = [
  [/^(?:\\(?:leq|le)|≤|<=)$/, "the less than or equal to sign"],
  [/^(?:\\(?:geq|ge)|≥|>=)$/, "the greater than or equal to sign"],
  [/^(?:\\(?:neq|ne)|≠)$/, "the not equal to sign"],
  [/^(?:\\lt|<)$/, "the less than sign"],
  [/^(?:\\gt|>)$/, "the greater than sign"],
  [/^=$/, "the equals sign"],
  [/^\+$/, "the plus sign"],
  [/^[-−]$/, "the minus sign"],
  [/^(?:\\(?:times|cdot)|×)$/, "the times sign"],
  [/^(?:\\div|÷)$/, "the division sign"],
];

/** One piece of maths (the inside of $...$) as words: "-2x \le 6" becomes "negative 2 x is less than or equal to 6". */
function mathWords(tex: string): string {
  const sign = SIGNS.find(([shape]) => shape.test(tex.trim()));
  if (sign) return sign[1];
  const kept: string[] = [];
  let s = tex.replace(/[−–—]/g, "-");
  // Words inside the maths are said as they are.
  s = s.replace(/\\(?:text|textbf|textit|mathrm|mathbf|mathit|operatorname)\s*\{([^{}]*)\}/g, (_, words: string) => {
    kept.push(words.replace(/-/g, " "));
    return ` ${KEPT}${kept.length - 1}${KEPT} `;
  });
  s = s.replace(/\\(?:left|right|displaystyle|quad|qquad|,|!|;|:| )/g, " ").replace(/\\boxed\s*\{([^{}]*)\}/g, "$1");
  // Letters written side by side are multiplied: say each one. Command names are left alone.
  s = s.replace(/\\[a-zA-Z]+|[a-zA-Z]{2,}/g, (m) => (m.startsWith("\\") ? m : m.split("").join(" ")));
  s = s.replace(/(\d)(?=[a-zA-Z(])/g, "$1 ");
  // A bracket straight after a number, a letter or another bracket is multiplied; after f, g or h it is a function.
  s = s.replace(/(?<!\\[a-zA-Z]*)([\da-ei-z)}])\s*\(/g, "$1 times (").replace(/(?<![\\a-zA-Z])([fgh])\s*\(/g, "$1 of (");
  s = s.replace(/\|([^|]+)\|/g, " the absolute value of ($1) ");
  // A minus sign with nothing before it to subtract from is "negative".
  s = s.replace(/\^\s*-\s*(\w+)/g, "^{-$1}");
  s = s.replace(/(^|[=<>(\[{,+*/≤≥≠]|\\(?:leq|le|geq|ge|neq|ne|lt|gt|times|cdot|div|pm|approx)(?![a-zA-Z]))\s*-\s*/g, "$1 negative ");
  s = s.replace(/-/g, " minus ");
  for (let i = 0; i < 3; i++) s = s.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, " $1 over $2 ");
  s = s.replace(/\\sqrt\s*\[([^\]]*)\]\s*\{([^{}]*)\}/g, " the $1th root of $2 ").replace(/\\sqrt\s*\{([^{}]*)\}/g, " the square root of $1 ").replace(/\\sqrt\s*(\w)/g, " the square root of $1 ");
  s = s.replace(/\^\s*(?:\{\s*\\circ\s*\}|\\circ(?![a-zA-Z]))|°/g, " degrees ");
  s = s.replace(/\^\s*(?:\{\s*2\s*\}|2(?!\d))/g, " squared ").replace(/\^\s*(?:\{\s*3\s*\}|3(?!\d))/g, " cubed ");
  s = s.replace(/\^\s*\{([^{}]*)\}/g, " to the power of $1 ").replace(/\^\s*(\w)/g, " to the power of $1 ");
  s = s.replace(/_\s*\{([^{}]*)\}/g, " sub $1 ").replace(/_\s*(\w)/g, " sub $1 ");
  s = s
    .replace(/\\(?:leq|le)(?![a-zA-Z])|≤|<=/g, " is less than or equal to ")
    .replace(/\\(?:geq|ge)(?![a-zA-Z])|≥|>=/g, " is greater than or equal to ")
    .replace(/\\(?:neq|ne)(?![a-zA-Z])|≠/g, " is not equal to ")
    .replace(/\\approx(?![a-zA-Z])|≈/g, " is about ")
    .replace(/\\lt(?![a-zA-Z])|</g, " is less than ")
    .replace(/\\gt(?![a-zA-Z])|>/g, " is greater than ")
    .replace(/=/g, " equals ")
    .replace(/\\(?:times|cdot|ast)(?![a-zA-Z])|[×·*]/g, " times ")
    .replace(/\\div(?![a-zA-Z])|÷/g, " divided by ")
    .replace(/\\pm(?![a-zA-Z])|±/g, " plus or minus ")
    .replace(/\+/g, " plus ")
    .replace(/(\d)\s*:\s*(?=\d)/g, "$1 to ")
    .replace(/\//g, " over ")
    .replace(/\\?%/g, " percent ")
    .replace(/\\infty(?![a-zA-Z])|∞/g, " infinity ")
    .replace(/\\(?:ldots|cdots|dots)(?![a-zA-Z])|…/g, " and so on ")
    .replace(/\\(?:rightarrow|Rightarrow|to|implies)(?![a-zA-Z])|[→⇒]/g, " gives ");
  // Anything else is said by its name (\pi is "pi"), and the brackets that only group are dropped.
  s = s.replace(/\\([a-zA-Z]+)/g, " $1 ").replace(/[{}\\]/g, " ");
  // A lone "a" would be said as the word "a".
  s = s.replace(/(^|\s)a(?=\s|$)/g, "$1A");
  s = s.replace(new RegExp(`${KEPT}(\\d+)${KEPT}`, "g"), (_, i: string) => kept[Number(i)]);
  return s.replace(/\s+/g, " ").trim();
}

/** The words around the maths: Markdown marks and emoji are dropped, and signs a voice would stumble on are spelled out. */
function plainWords(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}|>)\s*/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*(\d+)[.)]\s+/gm, "$1, ")
    .replace(/^\s*\|?[\s:|-]*-{3,}[\s:|-]*$/gm, " ")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?!\w)/g, "$1$2")
    .replace(/[`*|]/g, " ")
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, " ")
    .replace(/≤|<=/g, " is less than or equal to ")
    .replace(/≥|>=/g, " is greater than or equal to ")
    .replace(/≠/g, " is not equal to ")
    .replace(/≈/g, " is about ")
    .replace(/×/g, " times ")
    .replace(/÷/g, " divided by ")
    .replace(/−/g, " minus ")
    .replace(/[→⇒]/g, ", then ");
}

/** What the tutor wrote, as plain words for a voice. Maths in $...$ is read out; Markdown marks and emoji are left out. */
export function spoken(markdown: string): string {
  const source = markdown.replace(/\\\$/g, DOLLAR);
  let out = "";
  let from = 0;
  for (const m of source.matchAll(/\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g)) {
    out += `${plainWords(source.slice(from, m.index))} ${mathWords(m[1] ?? m[2])} `;
    from = m.index + m[0].length;
  }
  out += plainWords(source.slice(from));
  return out
    .replace(new RegExp(`${DOLLAR}\\s*(\\d[\\d,]*(?:\\.\\d+)?)`, "g"), "$1 dollars")
    .replace(new RegExp(DOLLAR, "g"), " dollars ")
    .replace(/\s+/g, " ")
    // A sign named by the words around it as well ("the $>$", "the symbol $<$", "the $\\le$ sign") is said once.
    .replace(/\b(the) the\b/gi, "$1")
    .replace(/\b(symbol|sign) the ([a-z ]+?) sign\b/gi, "$1 $2")
    .replace(/\bsign (sign|symbol)\b/gi, "$1")
    .replace(/ ([.,!?;:])/g, "$1")
    .trim();
}

/** Short forms whose full stop does not end a sentence. */
const SHORT = /(?:^|[\s(])(?:e\.g|i\.e|vs|etc|mr|mrs|ms|dr)$/i;

/**
 * The finished sentences at the start of `text`, and how many characters they
 * take up. A sentence ends at . ! or ? followed by a space, or at a line
 * break; never inside $...$, and never at a decimal point. Whatever comes
 * after the last ending is left for later: more of it may still be on its way.
 */
function finished(text: string): { done: string[]; used: number } {
  const done: string[] = [];
  let start = 0;
  let inline = false; // inside $...$
  let display = false; // inside $$...$$
  const end = (at: number) => {
    const sentence = text.slice(start, at).trim();
    if (sentence) done.push(sentence);
    start = at;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") {
      i++;
    } else if (c === "$") {
      if (text[i + 1] === "$" && !inline) {
        display = !display;
        i++;
      } else if (!display) {
        inline = !inline;
      }
    } else if (c === "\n") {
      inline = false; // maths between single dollar signs never runs over a line
      if (!display) end(i + 1);
    } else if ((c === "." || c === "!" || c === "?") && !inline && !display) {
      let j = i + 1;
      while (j < text.length && /["'”’)\]]/.test(text[j])) j++;
      if (j < text.length && /\s/.test(text[j]) && !(c === "." && SHORT.test(text.slice(start, i)))) {
        end(j);
        i = j - 1;
      }
    }
  }
  return { done, used: start };
}

/** Text split into sentences, so a voice can be handed one at a time. */
export function sentences(text: string): string[] {
  const { done, used } = finished(text);
  const rest = text.slice(used).trim();
  return rest ? [...done, rest] : done;
}

/**
 * Reads a reply aloud while it is still being written. Give `push` the whole
 * text so far each time more arrives: every sentence is passed to `out` once,
 * as soon as it is finished. `finish` passes on whatever is left.
 */
export function createReader(out: (sentence: string) => void) {
  let seen = "";
  let at = 0; // how much of `seen` has been passed on
  return {
    push(text: string) {
      if (!text.startsWith(seen)) at = 0; // not the same text any more: start again
      seen = text;
      const { done, used } = finished(text.slice(at));
      at += used;
      done.forEach(out);
    },
    finish() {
      const rest = seen.slice(at).trim();
      at = seen.length;
      if (rest) out(rest);
    },
  };
}

type Example = { problem: string; steps: { ask: string; work: string; why: string }[]; takeaway: string };

/**
 * A "Teach me" example as lines to read aloud, in the order they are shown.
 * Each part keeps its place in the list whether or not it is written yet (an
 * unwritten part is ""), so the lines already read can be counted. The
 * takeaway is only added once the example is `complete`.
 */
export function exampleLines(example: Example, complete: boolean): string[] {
  const lines = [example.problem.trim() ? `Example problem. ${example.problem.trim()}` : ""];
  example.steps.forEach((s, i) => {
    const [ask, work, why] = [s.ask.trim(), s.work.trim(), s.why.trim()];
    const step = `Step ${i + 1}.`;
    lines.push(ask ? `${step} ${ask}` : "", work ? (ask ? work : `${step} ${work}`) : "", why ? `Why: ${why}` : "");
  });
  if (complete) lines.push(example.takeaway.trim() ? `The idea to take with you. ${example.takeaway.trim()}` : "");
  return lines;
}
