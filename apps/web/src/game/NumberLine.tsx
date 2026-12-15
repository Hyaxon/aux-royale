import { SCORE_MAX, SCORE_MIN } from '@aux-royale/shared';
import { PlayerAvatar } from './PlayerAvatar';

const STEPS = SCORE_MAX - SCORE_MIN + 1;
/** Horizontal position of a score's column center, as a percentage of the line's width. */
const at = (score: number) => ((score - SCORE_MIN + 0.5) / STEPS) * 100;

/**
 * Everyone's rating on a 1–10 line: each player's avatar (and name, where there's room) stacked
 * above the number they gave, with a marker for the average. A rating that doesn't score (the
 * song's owner) is shown faded.
 */
export function NumberLine({
  ratings,
  mean,
  unscoredId,
  nameOf,
}: {
  ratings: Record<string, number>;
  mean: number | null;
  unscoredId: string | null;
  nameOf: (id: string) => string;
}) {
  const byScore = new Map<number, string[]>();
  for (const [id, score] of Object.entries(ratings)) {
    byScore.set(score, [...(byScore.get(score) ?? []), id]);
  }
  const summary = [
    ...[...byScore]
      .sort(([a], [b]) => b - a)
      .map(([s, ids]) => `${ids.map(nameOf).join(', ')}: ${s}`),
    mean != null ? `average ${mean.toFixed(1)}` : null,
  ]
    .filter(Boolean)
    .join('; ');

  return (
    <div
      className="number-line"
      role="img"
      aria-label={`Ratings on a line from 1 to 10. ${summary}.`}
    >
      <div className="nl-stacks">
        {Array.from({ length: STEPS }, (_, i) => i + SCORE_MIN).map((n) => (
          <div key={n} className="nl-col">
            {(byScore.get(n) ?? []).map((id) => (
              <span key={id} className={id === unscoredId ? 'nl-chip unscored' : 'nl-chip'}>
                <PlayerAvatar id={id} />
                <span className="nl-name">{nameOf(id)}</span>
              </span>
            ))}
          </div>
        ))}
        {mean != null && (
          <div className="nl-mean" style={{ left: `${at(mean)}%` }}>
            <span>{mean.toFixed(1)}</span>
          </div>
        )}
      </div>
      <div className="nl-axis" aria-hidden>
        {Array.from({ length: STEPS }, (_, i) => (
          <span key={i}>{i + SCORE_MIN}</span>
        ))}
      </div>
    </div>
  );
}
