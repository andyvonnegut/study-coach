import type { AnswerKey } from "@/lib/grading/compare";
import { leaksAnswer } from "@/lib/grading/leak";

const FALLBACK = "Let's keep working toward it together. What do you think the next step is?";

/**
 * Sits between the tutor model and the browser. Text is released a sentence
 * at a time, and any sentence that would state the final answer is withheld.
 *  - "open":   he already got it right; nothing to protect.
 *  - "guard":  release sentence by sentence, dropping leaks.
 *  - "buffer": hold everything until the verdict is known (photo answers).
 */
export class AnswerGate {
  private pending = "";
  private released = "";
  private blocked = 0;

  constructor(
    private mode: "open" | "guard" | "buffer",
    private key: AnswerKey,
    private acceptedForms: string[],
    private emit: (text: string) => void,
  ) {}

  push(delta: string) {
    if (this.mode === "open") return this.release(delta);
    this.pending += delta;
    if (this.mode === "buffer") return;
    // release every complete sentence, keep the unfinished tail
    const cut = Math.max(this.pending.lastIndexOf(". "), this.pending.lastIndexOf("! "), this.pending.lastIndexOf("? "), this.pending.lastIndexOf("\n"));
    if (cut < 0) return;
    const ready = this.pending.slice(0, cut + 1);
    this.pending = this.pending.slice(cut + 1);
    this.check(ready);
  }

  /** Call when the stream ends. correct=true lifts the guard for whatever is still held. */
  finish(correct: boolean): string {
    if (this.pending) {
      if (correct || this.mode === "open") this.release(this.pending);
      else this.check(this.pending);
      this.pending = "";
    }
    if (this.blocked > 0 && this.released.trim().length < 20) this.release((this.released.trim() ? " " : "") + FALLBACK);
    return this.released;
  }

  private check(text: string) {
    for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
      if (!sentence.trim()) continue;
      if (leaksAnswer(sentence, this.key, this.acceptedForms)) this.blocked++;
      else this.release(sentence + " ");
    }
  }

  private release(text: string) {
    this.released += text;
    this.emit(text);
  }
}
