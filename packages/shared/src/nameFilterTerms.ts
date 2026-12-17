/**
 * Terms refused in player names, ROT13-encoded so the source doesn't spell them out. Decode one
 * with `rot13` from ./nameFilter (it's its own inverse) when reviewing or extending the list.
 *
 * Keep both lists to really offensive words: slurs, hate terms and strong profanity. Each entry
 * is lowercase letters only. Repeated letters in a name are already handled by the matcher.
 */

/** Matched anywhere in a name, even run together with other words: no common word contains them. */
export const ANYWHERE_TERMS: readonly string[] = [
  'avttre',
  'avttn',
  'avtte',
  'snttbg',
  'sntbg',
  'jrgonpx',
  'genaal',
  'ergneq',
  'shpx',
  'zbgureshpxre',
  'juber',
  'ovgpu',
  'fyhg',
  'zbyrfg',
  'uvgyre',
  'xxx',
  'crqbcuvyr',
  'cnrqbcuvyr',
  'ornare',
  'gbjryurnq',
  'enturnq',
  'fnaqavttre',
  'wvtnobb',
  'cbepuzbaxrl',
];

/** Matched only as a whole word, because they hide inside innocent words and names. */
export const WORD_TERMS: readonly string[] = [
  'phag',
  'pbpx',
  'fuvg',
  'chffl',
  'xvxr',
  'fcvp',
  'puvax',
  'pbba',
  'tbbx',
  'qlxr',
  'snt',
  'sntf',
  'encr',
  'encvfg',
  'anmv',
  'anmvf',
  'urvy',
  'cnxv',
  'gjng',
  'jnaxre',
  'xlf',
  'ubzb',
  'gvgf',
  'phz',
  'wvmm',
  'qvyqb',
];
