import { describe, expect, it } from 'vitest';
import { isNameAllowed, rot13 } from './nameFilter';
import { ANYWHERE_TERMS, WORD_TERMS } from './nameFilterTerms';
import { nameProblem } from './lobby';

// Offensive inputs are written ROT13 (decoded here) so this file doesn't spell them out either.
const f = rot13('shpx'); // strong profanity, matched anywhere
const slur = rot13('snttbg'); // a slur, matched anywhere
const c = rot13('phag'); // matched only as a whole word (think Scunthorpe)

const spaced = (w: string) => [...w].join(' ');
const dotted = (w: string) => [...w].join('.');
const stretched = (w: string) => w.replace(/(.)/, '$1$1$1$1');
const shouty = (w: string) => w.toUpperCase();

describe('isNameAllowed', () => {
  it('allows ordinary names, emoji and accents', () => {
    for (const name of [
      'Alice',
      'Bob',
      'DJ Carol',
      'Zoë',
      'José',
      '🎧 Sam',
      'xX_Riley_Xx',
      'Jordan99',
    ]) {
      expect(isNameAllowed(name), name).toBe(true);
    }
  });

  it('avoids the classic false positives', () => {
    const innocent = [
      'Scunthorpe',
      'Cassandra',
      'Dickens',
      'Hancock',
      'Peacock',
      'Hitchcock',
      'Shiitake fan',
      'Spicy',
      'Raccoon',
      'Grape',
      'Therapist Tom',
      'Nazir',
      'Nigeria',
      'Niger River',
      'Homogenous',
      'Kyshawn',
      'Pakistan',
      'Cumbria',
      'Documentary',
      'Titus',
      'Rapunzel',
      'Assassin',
      'Arsenal',
      'Sussex',
      'Fagerström',
      'Matsushita',
      'Kim K',
      'Grapefruit',
    ];
    for (const name of innocent) expect(isNameAllowed(name), name).toBe(true);
  });

  it('refuses listed words, alone or inside a name', () => {
    expect(isNameAllowed(f)).toBe(false);
    expect(isNameAllowed(`Big ${slur}`)).toBe(false);
    expect(isNameAllowed(`xx${f}xx`)).toBe(false); // anywhere-terms hide in other text too
    expect(isNameAllowed(c)).toBe(false);
    expect(isNameAllowed(`DJ ${c}`)).toBe(false);
  });

  it('sees through spacing, punctuation, case, stretching and camelCase', () => {
    for (const w of [f, slur, c]) {
      expect(isNameAllowed(spaced(w)), 'spaced').toBe(false);
      expect(isNameAllowed(dotted(w)), 'dotted').toBe(false);
      expect(isNameAllowed(shouty(w)), 'shouty').toBe(false);
      expect(isNameAllowed(stretched(w)), 'stretched').toBe(false);
    }
    const cap = c[0]!.toUpperCase() + c.slice(1);
    expect(isNameAllowed(`Big${cap}`)).toBe(false); // camelCase splits words
  });

  it('sees through l33t, accents and look-alike letters', () => {
    expect(isNameAllowed(f.replace('u', 'ü'))).toBe(false);
    expect(isNameAllowed(slur.replace('a', '4').replace('o', '0'))).toBe(false);
    expect(isNameAllowed(slur.replace(/g/g, '9'))).toBe(false);
    expect(isNameAllowed(f.replace('c', 'с'))).toBe(false); // Cyrillic es
    expect(isNameAllowed(c.replace('u', 'υ'))).toBe(false); // Greek upsilon
  });

  it('refuses every listed term as a plain name', () => {
    for (const t of [...ANYWHERE_TERMS, ...WORD_TERMS])
      expect(isNameAllowed(rot13(t)), t).toBe(false);
  });

  it('keeps the term lists encoded and tidy', () => {
    for (const t of [...ANYWHERE_TERMS, ...WORD_TERMS]) expect(t).toMatch(/^[a-z]+$/);
    expect(rot13(rot13('abc xyz'))).toBe('abc xyz');
  });
});

describe('nameProblem', () => {
  it('explains empty, too long and refused names', () => {
    expect(nameProblem('Alice')).toBeNull();
    expect(nameProblem('   ')).toMatch(/Pick a name/);
    expect(nameProblem('x'.repeat(40))).toMatch(/Pick a name/);
    expect(nameProblem(spaced(f))).toMatch(/isn’t allowed/);
  });
});
