/** Writing that puts no spaces between words: Thai, Lao, Tibetan, Burmese, Khmer, Chinese and Japanese, with their marks. */
const NO_SPACE = /[\u0E00-\u0EFF\u0F00-\u0FFF\u1000-\u109F\u1780-\u17FF\u19E0-\u19FF\u3000-\u30FF\u31F0-\u31FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF01-\uFF65\u{20000}-\u{3FFFF}]/u;
const DIGIT = /\p{Nd}/u;

/** What stands between two words on one line. scripts/languages.py word_gap is the export's side of this. */
export function wordGap(before: string, after: string): "" | " " {
  const a = [...before].at(-1);
  const b = [...after][0];
  if (!a || !b) return "";
  const na = NO_SPACE.test(a);
  const nb = NO_SPACE.test(b);
  return (na && nb) || (na && DIGIT.test(b)) || (nb && DIGIT.test(a)) ? "" : " ";
}

/** One line of text from words, with spaces only where the writing has them. */
export function joinWords(texts: string[]): string {
  return texts.reduce((line, t) => (line ? line + wordGap(line, t) + t : t), "");
}
