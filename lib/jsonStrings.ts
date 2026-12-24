/**
 * Reads JSON while it is still being written and reports each string value
 * the moment its closing quote arrives, with where it sits in the document.
 * Used to show a structured reply piece by piece instead of all at the end.
 */
export type JsonPath = (string | number)[];
type Frame = { kind: "object"; key: string | null; wantKey: boolean } | { kind: "array"; index: number };

export class JsonStrings {
  private stack: Frame[] = [];
  private raw: string | null = null; // the string being read, still escaped
  private escaped = false;

  /** Feed the next characters; returns the string values that were completed by them, in order. */
  feed(chunk: string): { path: JsonPath; value: string }[] {
    const out: { path: JsonPath; value: string }[] = [];
    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk[i];
      if (this.raw !== null) {
        if (this.escaped) {
          this.raw += ch;
          this.escaped = false;
        } else if (ch === "\\") {
          this.raw += ch;
          this.escaped = true;
        } else if (ch === '"') {
          const value = decode(this.raw);
          this.raw = null;
          const top = this.stack.at(-1);
          if (top?.kind === "object" && top.wantKey) {
            top.key = value;
            top.wantKey = false;
          } else {
            out.push({ path: this.stack.map((f) => (f.kind === "object" ? (f.key ?? "") : f.index)), value });
          }
        } else {
          this.raw += ch;
        }
        continue;
      }
      if (ch === '"') this.raw = "";
      else if (ch === "{") this.stack.push({ kind: "object", key: null, wantKey: true });
      else if (ch === "[") this.stack.push({ kind: "array", index: 0 });
      else if (ch === "}" || ch === "]") this.stack.pop();
      else if (ch === ",") {
        const top = this.stack.at(-1);
        if (top?.kind === "object") top.wantKey = true;
        else if (top) top.index++;
      }
    }
    return out;
  }
}

function decode(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    return raw;
  }
}
