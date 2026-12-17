import { ANYWHERE_TERMS, WORD_TERMS } from './nameFilterTerms';

/**
 * Refuses player names containing really offensive words (slurs, hate terms, strong profanity),
 * while leaving ordinary names alone. Pure and synchronous: runs on the server for every join and
 * rename, and in the browser for an instant message.
 *
 * What it sees through: case, accents, look-alike letters from other alphabets, l33t digits and
 * symbols, spacing or punctuation between letters, and stretched letters ("fuuuck").
 *
 * What it avoids: the Scunthorpe problem. Short words that hide inside innocent words and names
 * are only matched as whole words (WORD_TERMS); only words with no innocent superstrings are
 * matched anywhere (ANYWHERE_TERMS). Ordinary names will always matter more than catching every
 * creative spelling, and hosts can still kick.
 */

/** ROT13 for lowercase letters; it's its own inverse. The term lists are stored encoded. */
export const rot13 = (s: string): string =>
  s.replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 97 + 13) % 26) + 97));

/** Letters from other alphabets that look like Latin ones. */
const LOOKALIKES: Record<string, string> = {
  а: 'a',
  в: 'b',
  с: 'c',
  ԁ: 'd',
  е: 'e',
  ё: 'e',
  һ: 'h',
  і: 'i',
  ї: 'i',
  ј: 'j',
  к: 'k',
  м: 'm',
  н: 'h',
  о: 'o',
  р: 'p',
  ѕ: 's',
  т: 't',
  у: 'y',
  х: 'x',
  ɡ: 'g',
  ı: 'i',
  ο: 'o',
  α: 'a',
  ε: 'e',
  ι: 'i',
  κ: 'k',
  ν: 'v',
  ρ: 'p',
  τ: 't',
  υ: 'u',
  χ: 'x',
  ß: 'ss',
};

/** Digits and symbols used as letters. `1` and `|` could be i or l, so both readings are tried. */
const LEET: Record<string, string> = {
  '0': 'o',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '6': 'g',
  '7': 't',
  '8': 'b',
  '9': 'g',
  '@': 'a',
  $: 's',
  '!': 'i',
  '+': 't',
  '€': 'e',
};

/** Words in the name, keeping case for camelCase splitting ("BigWord" → "Big", "Word"). */
function rawWords(name: string): string[] {
  return name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^\p{L}\p{N}@$!+|€]+/u)
    .filter(Boolean);
}

/** Lowercase Latin letters only, for each reading of ambiguous characters. */
function readings(text: string): string[] {
  const base = [...text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()]
    .map((c) => LOOKALIKES[c] ?? LEET[c] ?? c)
    .join('');
  const variants = new Set([base.replace(/[1|]/g, 'i'), base.replace(/[1|]/g, 'l')]);
  return [...variants].map((v) => v.replace(/[^a-z]/g, ''));
}

/** "fuck" → /f+u+c+k+/: tolerates stretched letters without merging real doubles ("gg"). */
const stretchy = (term: string) => [...term].map((c) => `${c}+`).join('');

const ANYWHERE = new RegExp(ANYWHERE_TERMS.map((t) => stretchy(rot13(t))).join('|'));
const WHOLE_WORD = new RegExp(`^(?:${WORD_TERMS.map((t) => stretchy(rot13(t))).join('|')})$`);

/** Words to test whole: each word, plus runs of single letters joined ("c u n t" → "cunt"). */
function wordCandidates(name: string): string[] {
  const words = rawWords(name);
  const out = [...words];
  let run = '';
  for (const w of [...words, '']) {
    if ([...w].length === 1) run += w;
    else {
      if ([...run].length > 1) out.push(run);
      run = '';
    }
  }
  return out;
}

export function isNameAllowed(name: string): boolean {
  if (readings(name).some((r) => ANYWHERE.test(r))) return false;
  return !wordCandidates(name).some((w) => readings(w).some((r) => WHOLE_WORD.test(r)));
}

export const NAME_NOT_ALLOWED = 'That name isn’t allowed here. Try a different one.';
