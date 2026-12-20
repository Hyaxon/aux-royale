import type { BracketGameView, BracketMatchView } from '@aux-royale/shared';

/** What's happening in a match, in a sentence: the count-in, the vote, then the result. */
export function matchStatus(
  game: BracketGameView,
  match: BracketMatchView,
  startIn: number,
  now: number,
): string {
  const p = game.phase;
  const a = game.songs[match.a]!;
  const b = game.songs[match.b!]!;
  const decided = match.winner !== null;
  return p.kind === 'playing' && startIn > 0
    ? `Song ${p.side.toUpperCase()} starting in ${startIn}`
    : p.kind === 'playing'
      ? match.quick
        ? 'You’ve heard both. The match ends as soon as everyone votes.'
        : p.side === 'a'
          ? 'Song A first. You can vote any time.'
          : 'Now song B. Change your vote if you like.'
      : p.kind === 'voting'
        ? `Last call: ${Math.max(0, Math.ceil((p.until - now) / 1000))}s to vote`
        : decided
          ? match.coinFlip
            ? `A tie, ${match.tally?.a ?? 0}–${match.tally?.b ?? 0}. A coin flip decided it.`
            : `${match.winner === 'a' ? a.title : b.title} wins, ${Math.max(match.tally?.a ?? 0, match.tally?.b ?? 0)}–${Math.min(match.tally?.a ?? 0, match.tally?.b ?? 0)}.`
          : '';
}
