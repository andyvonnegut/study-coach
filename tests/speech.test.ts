import { describe, expect, it } from "vitest";
import { createReader, exampleLines, sentences, spoken } from "@/lib/speech/say";
import { pickVoice } from "@/lib/speech/voice";

/** Made-up tutor wording and made-up device voices throughout. */

describe("turning what the tutor wrote into words for a voice", () => {
  it("leaves out Markdown marks and emoji", () => {
    expect(spoken("**Close!** You got the *direction* right 👍")).toBe("Close! You got the direction right");
    expect(spoken("## Next\n- Look at the `dot`.\n- See [this page](https://example.com/a).")).toBe("Next Look at the dot. See this page.");
    expect(spoken("1. Subtract first\n2. Then divide")).toBe("1, Subtract first 2, Then divide");
  });

  it("reads comparisons, with a leading minus as negative", () => {
    expect(spoken("Solve $-2x \\le 6$ for me.")).toBe("Solve negative 2 x is less than or equal to 6 for me.");
    expect(spoken("$x \\geq -3$")).toBe("x is greater than or equal to negative 3");
    expect(spoken("$n < 4$ and $n \\ne 0$")).toBe("n is less than 4 and n is not equal to 0");
    expect(spoken("$5 - 3 = 2$")).toBe("5 minus 3 equals 2");
    expect(spoken("so x ≥ 2")).toBe("so x is greater than or equal to 2");
    expect(spoken("Does the symbol $<$ leave it out? The $\\le$ sign keeps it.")).toBe("Does the symbol less than leave it out? The less than or equal to sign keeps it.");
    expect(spoken("What does that do to $>$? Look at the $\\le$ too.")).toBe("What does that do to the greater than sign? Look at the less than or equal to sign too.");
  });

  it("reads fractions, powers and roots", () => {
    expect(spoken("$\\frac{3}{4}$")).toBe("3 over 4");
    expect(spoken("$\\dfrac{-1}{2}x$")).toBe("negative 1 over 2 x");
    expect(spoken("$x^2 + y^{3}$")).toBe("x squared plus y cubed");
    expect(spoken("$2^{10}$, $3^n$ and $10^{-2}$")).toBe("2 to the power of 10, 3 to the power of n and 10 to the power of negative 2");
    expect(spoken("$\\sqrt{16} = 4$")).toBe("the square root of 16 equals 4");
    expect(spoken("$3/4$")).toBe("3 over 4");
  });

  it("reads multiplying, dividing and brackets", () => {
    expect(spoken("$3 \\times 4 \\div 2$")).toBe("3 times 4 divided by 2");
    expect(spoken("$2(x + 3) = 10$")).toBe("2 times (x plus 3) equals 10");
    expect(spoken("$3xy$")).toBe("3 x y");
    expect(spoken("$f(x) = 2x + 1$")).toBe("f of (x) equals 2 x plus 1");
    expect(spoken("$a + b$")).toBe("A plus b");
    expect(spoken("$|x - 2| \\le 5$")).toBe("the absolute value of (x minus 2) is less than or equal to 5");
    expect(spoken("the point $(3, -4)$")).toBe("the point (3, negative 4)");
  });

  it("reads units, money, percent and degrees", () => {
    expect(spoken("$5\\text{ cm}$ long")).toBe("5 cm long");
    expect(spoken("It costs \\$4.50 a ticket.")).toBe("It costs 4.50 dollars a ticket.");
    expect(spoken("$25\\%$ of $80$")).toBe("25 percent of 80");
    expect(spoken("$90^\\circ$")).toBe("90 degrees");
    expect(spoken("$2\\pi r$")).toBe("2 pi r");
  });

  it("reads maths set on its own line", () => {
    expect(spoken("Start here:\n\n$$3x + 2 = 11$$\n\nThen subtract.")).toBe("Start here: 3 x plus 2 equals 11 Then subtract.");
  });
});

describe("splitting into sentences", () => {
  it("ends a sentence at a full stop, question mark or line break", () => {
    expect(sentences("Close! What happens next? Try it.")).toEqual(["Close!", "What happens next?", "Try it."]);
    expect(sentences("First line\nSecond line")).toEqual(["First line", "Second line"]);
  });

  it("does not stop at a decimal point, inside maths, or at a short form", () => {
    expect(sentences("Use 3.5 here. Then stop.")).toEqual(["Use 3.5 here.", "Then stop."]);
    expect(sentences("Look at $x = 2. 5$ first. Done.")).toEqual(["Look at $x = 2. 5$ first.", "Done."]);
    expect(sentences("Pick a number, e.g. four. Good.")).toEqual(["Pick a number, e.g. four.", "Good."]);
  });
});

describe("reading a reply while it is being written", () => {
  it("passes on each sentence once, as soon as it is finished, and the rest at the end", () => {
    const said: string[] = [];
    const reader = createReader((s) => said.push(s));
    reader.push("Clo");
    reader.push("Close! You got the dir");
    expect(said).toEqual(["Close!"]);
    reader.push("Close! You got the direction right. Now look at $x \\le 3.");
    expect(said).toEqual(["Close!", "You got the direction right."]);
    reader.push("Close! You got the direction right. Now look at $x \\le 3.5$ again.");
    expect(said).toHaveLength(2); // the last full stop may be followed by more
    reader.finish();
    expect(said).toEqual(["Close!", "You got the direction right.", "Now look at $x \\le 3.5$ again."]);
    reader.finish();
    expect(said).toHaveLength(3);
  });

  it("starts again when the text is replaced by a different one", () => {
    const said: string[] = [];
    const reader = createReader((s) => said.push(s));
    reader.push("One thing. Two");
    reader.push("Another thing. More");
    reader.finish();
    expect(said).toEqual(["One thing.", "Another thing.", "More"]);
  });
});

describe("a worked example as lines to read", () => {
  const example = {
    problem: "Solve $3x \\le 12$.",
    steps: [
      { ask: "What undoes multiplying?", work: "Divide both sides by $3$.", why: "It keeps the two sides balanced." },
      { ask: "", work: "So $x \\le 4$.", why: "" },
    ],
    takeaway: "Undo one thing at a time.",
  };

  it("keeps the order on screen and names each step once", () => {
    expect(exampleLines(example, true)).toEqual([
      "Example problem. Solve $3x \\le 12$.",
      "Step 1. What undoes multiplying?",
      "Divide both sides by $3$.",
      "Why: It keeps the two sides balanced.",
      "",
      "Step 2. So $x \\le 4$.",
      "",
      "The idea to take with you. Undo one thing at a time.",
    ]);
  });

  it("holds the takeaway back until the example is complete, and keeps a place for parts not written yet", () => {
    const partly = { problem: "Solve $3x \\le 12$.", steps: [{ ask: "What undoes multiplying?", work: "", why: "" }], takeaway: "Undo one thing at a time." };
    expect(exampleLines(partly, false)).toEqual(["Example problem. Solve $3x \\le 12$.", "Step 1. What undoes multiplying?", "", ""]);
  });
});

describe("choosing the voice", () => {
  const v = (name: string, lang = "en-US", isDefault = false) => ({ name, lang, default: isDefault });

  it("takes the calm female voice each kind of device has", () => {
    expect(pickVoice([v("Albert"), v("Daniel", "en-GB"), v("Samantha"), v("Fred")])?.name).toBe("Samantha");
    expect(pickVoice([v("Samantha"), v("Ava (Premium)"), v("Alex")])?.name).toBe("Ava (Premium)");
    expect(pickVoice([v("Google Deutsch", "de-DE"), v("Google UK English Male", "en-GB"), v("Google US English"), v("Google UK English Female", "en-GB")])?.name).toBe("Google US English");
    expect(pickVoice([v("Chrome OS UK English", "en-GB"), v("Chrome OS US English")])?.name).toBe("Chrome OS US English");
    expect(pickVoice([v("Microsoft David - English (United States)"), v("Microsoft Zira - English (United States)")])?.name).toBe("Microsoft Zira - English (United States)");
    expect(pickVoice([v("Microsoft Guy Online (Natural) - English (United States)"), v("Microsoft Aria Online (Natural) - English (United States)")])?.name).toBe("Microsoft Aria Online (Natural) - English (United States)");
  });

  it("falls back to an English voice, American first, and never to another language", () => {
    expect(pickVoice([v("Voice A", "fr-FR", true), v("Voice B", "en-GB"), v("Voice C", "en_US")])?.name).toBe("Voice C");
    expect(pickVoice([v("Voice A", "fr-FR"), v("Voice B", "en-AU")])?.name).toBe("Voice B");
    expect(pickVoice([v("Amélie", "fr-FR", true)])).toBeNull();
    expect(pickVoice([])).toBeNull();
  });
});
