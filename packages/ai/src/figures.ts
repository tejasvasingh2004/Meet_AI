/**
 * The numbers in a text, for checking an answer against what was said. Models
 * write digits. People say words, and careful transcripts keep them: "twenty
 * five Euro", "not more than twelve fifty".
 */

/** Digits only: "25", "12.50" and "40,000" are figures, "two" is not. */
export function figuresIn(text: string): Set<number> {
  return new Set([...text.matchAll(/\d+(?:,\d{3})*(?:\.\d+)?/g)].map(([n]) => Number(n.replaceAll(",", ""))));
}

const numbered = (words: string, valueOf: (position: number) => number) => new Map(words.split(" ").map((word, i) => [word, valueOf(i)]));
const SMALL = numbered(
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen",
  (i) => i,
);
const TENS = numbered("twenty thirty forty fifty sixty seventy eighty ninety", (i) => 10 * (i + 2));
const SCALES = numbered("hundred thousand million billion", (i) => [100, 1e3, 1e6, 1e9][i]!);

/**
 * Every number a text may be stating in words. Speech is ambiguous, and all
 * readings count: "twelve fifty" is 12, 50 and 12.50. That is lenient on
 * purpose. This is what an answer is compared with, and the figure to catch is
 * the one nobody said in any form.
 */
export function spokenFiguresIn(text: string): Set<number> {
  const words = text.toLowerCase().match(/[a-z]+|[^a-z\s-]/g) ?? [];
  const found = new Set<number>();

  /** The number below a hundred that starts at `i`, and where it ends. */
  const read = (i: number): { value: number; next: number } | undefined => {
    const word = words[i] ?? "";
    const tens = TENS.get(word);
    const unit = SMALL.get(tens === undefined ? word : (words[i + 1] ?? ""));
    if (tens === undefined) return unit === undefined ? undefined : { value: unit, next: i + 1 };
    return unit && unit < 10 ? { value: tens + unit, next: i + 2 } : { value: tens, next: i + 1 };
  };

  for (let i = 0; i < words.length; i++) {
    if (words[i] === "point") {
      const tenths = read(i + 1);
      if (tenths) found.add(Number(`0.${tenths.value}`));
    }
    const number = read(i);
    if (!number) continue;
    const { value, next } = number;
    found.add(value);
    const scale = SCALES.get(words[next] ?? "");
    if (scale) {
      const rest = read(words[next + 1] === "and" ? next + 2 : next + 1);
      found.add(value * scale).add(value * scale + (rest?.value ?? 0));
    }
    const decimals = words[next] === "point" ? read(next + 1) : undefined;
    if (decimals) found.add(Number(`${value}.${decimals.value}`));
    const cents = read(next);
    if (cents && cents.value >= 10) found.add(value + cents.value / 100);
    i = next - 1;
  }
  return found;
}
