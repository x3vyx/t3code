const WORD = /[\p{L}\p{N}]+/gu;
const EMPTY_WORDS = new Set(
  "a ai add an and any app best can create do for free from generate generation generator good help i in into it local make making me my need new of on open or our program software some that the this to tool use using want with".split(
    " ",
  ),
);
/** What work is done on, and how it should be. It says little about the work. */
const COMMON_WORDS = new Set(
  "anime art character clip fast file game image large model motion people photo picture project quick simple small text video".split(
    " ",
  ),
);
/** The words of these alone would say something else. */
const PHRASES = [
  [/text[\s_-]+to[\s_-]+speech/gu, "tts"],
  [/speech[\s_-]+to[\s_-]+text/gu, "stt"],
  [/background[\s_-]+noise/gu, "noise"],
] as const;

export function wordsOf(text: string): ReadonlyArray<string> {
  const plain = PHRASES.reduce(
    (rest, [phrase, word]) => rest.replaceAll(phrase, word),
    text.toLowerCase(),
  );
  return [...new Set(plain.match(WORD))].filter((word) => !EMPTY_WORDS.has(word));
}

/** `upscale`, `upscaler` and `upscaling` are one word here, but `text` and `texture` are not. */
function sameWord(a: string, b: string) {
  if (a === b) return true;
  const shorter = Math.min(a.length, b.length);
  if (shorter < 4 || Math.max(a.length, b.length) - shorter > shorter - 2) return false;
  let shared = 0;
  while (shared < shorter && a[shared] === b[shared]) shared++;
  return shared >= (shorter > 5 ? shorter - 1 : shorter);
}

export const isCommon = (word: string) =>
  COMMON_WORDS.values().some((common) => sameWord(common, word));

export function hasWord(text: string) {
  let words: ReadonlyArray<string> | undefined;
  return (word: string) => (words ??= wordsOf(text)).some((known) => sameWord(known, word));
}
