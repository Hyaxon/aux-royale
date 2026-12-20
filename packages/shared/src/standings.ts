/** Scores and the order they put players in. */
export interface Standings {
  /** Points, or in Top Ratings the average rating your songs received. */
  scores: Record<string, number>;
  /** Participants best-first, with ties broken deterministically. */
  ranking: string[];
}

export interface StandingsChange {
  /** Points gained on the last song. Can be negative when scores are averages. */
  points: number;
  /** Places moved: 2 is up two, -1 is down one. */
  places: number;
}

/**
 * What the last song changed for each player, given the standings from before it. Nobody "moves"
 * on the first song to score: until then the order is only the order people sat down in.
 */
export function standingsChange(
  before: Standings,
  after: Standings,
): Record<string, StandingsChange> {
  const started = Object.values(before.scores).some((n) => n !== 0);
  return Object.fromEntries(
    after.ranking.map((id, place) => {
      const was = before.ranking.indexOf(id);
      const gained = (after.scores[id] ?? 0) - (before.scores[id] ?? 0);
      return [
        id,
        {
          // One decimal, like the scores, so 0.1 + 0.2 doesn't show.
          points: Math.round(gained * 10) / 10,
          places: started && was !== place && was !== -1 ? was - place : 0,
        },
      ];
    }),
  );
}
