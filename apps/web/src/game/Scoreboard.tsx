import { PlayerAvatar } from './PlayerAvatar';
import type { ScoreRow } from './scoreStatus';

/**
 * The always-on game status: everyone's score in rank order and what they're doing (voted,
 * still deciding, away). A sidebar on wide screens; a compact strip above the song on phones.
 */
export function Scoreboard({
  rows,
  you,
  nameOf,
  note,
}: {
  rows: ScoreRow[];
  you: string;
  nameOf: (id: string) => string;
  note?: string;
}) {
  return (
    <aside className="card scoreboard" aria-labelledby="scoreboard-title">
      <div className="scoreboard-head">
        <h2 id="scoreboard-title">Scoreboard</h2>
        {note && <span className="muted small">{note}</span>}
      </div>
      <ol>
        {rows.map((row, i) => (
          <li
            key={row.id}
            className={[row.id === you ? 'me' : '', row.status ? `is-${row.status.tone}` : '']
              .filter(Boolean)
              .join(' ')}
          >
            <span className="rank" aria-label={`Rank ${i + 1}`}>
              {i + 1}
            </span>
            <PlayerAvatar id={row.id} />
            <span className="player-name">{nameOf(row.id)}</span>
            {row.status && <span className="status">{row.status.label}</span>}
            <span className="points">
              {row.delta && <span className="delta">+{row.delta} </span>}
              {row.score}
            </span>
          </li>
        ))}
      </ol>
    </aside>
  );
}
