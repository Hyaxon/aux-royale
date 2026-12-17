import {
  roundName,
  type BracketGameView,
  type BracketMatchView,
  type ClientMessage,
  type LobbyView,
  type Side,
  type Track,
} from '@aux-royale/shared';
import { radioGroupKeys, rovingTabIndex } from '../a11y';
import { useNow } from '../hooks/useNow';
import { SongPlayer } from '../player/SongPlayer';
import { Announce, PlaylistForm, ProgressBar } from './GameScreen';
import { useRememberMyPlaylist } from './useRememberMyPlaylist';
import { PlayerAvatar } from './PlayerAvatar';
import { Scoreboard } from './Scoreboard';
import { presenceStatus, type PlayerStatus, type ScoreRow } from './scoreStatus';
import { Submitting } from './WhoScreen';

type NameOf = (id: string) => string;

interface Props {
  lobby: LobbyView;
  game: BracketGameView;
  send: (msg: ClientMessage) => void;
  serverNow: () => number;
}

/** Battle of the Bangers: songs go head to head in a knockout bracket until one is champion. */
export function BracketScreen({ lobby, game, send, serverNow }: Props) {
  const isHost = lobby.hostId === lobby.you;
  // Playlist mode: remember the playlist you brought, like Rate the Playlist does.
  useRememberMyPlaylist(game.entries[lobby.you]);
  const nameOf: NameOf = (id) =>
    id === lobby.you ? 'You' : (lobby.players.find((p) => p.id === id)?.name ?? 'Someone who left');
  const phase = game.phase;
  const matchIndex = 'match' in phase ? phase.match : null;
  const match = matchIndex !== null ? game.matches[matchIndex] : undefined;
  const played = game.matches.filter((m) => m.b !== null);
  const matchNumber = match ? played.indexOf(match) + 1 : 0;

  return (
    <div className={phase.kind === 'results' ? 'game' : 'game with-side'}>
      <Announce text={announce(game, match)} />
      <header className="game-header">
        <div>
          <p className="muted small">Battle of the Bangers</p>
          <h1 className="game-title">
            {phase.kind === 'collecting'
              ? game.settings.source === 'picks'
                ? 'Pick your bangers'
                : 'Bring a playlist'
              : phase.kind === 'results'
                ? 'The champion'
                : match
                  ? roundName(match.round, game.totalRounds)
                  : 'The bracket'}
          </h1>
        </div>
        {match && (
          <span className="pill">
            Match {matchNumber} of {totalMatches(game)}
          </span>
        )}
      </header>
      {phase.kind !== 'results' && (
        <Scoreboard rows={scoreRows(lobby, game, match)} you={lobby.you} nameOf={nameOf} />
      )}
      <div className="game-main">
        {phase.kind === 'collecting' && (
          <Collecting lobby={lobby} game={game} send={send} nameOf={nameOf} />
        )}
        {match && matchIndex !== null && (
          <Match
            game={game}
            match={match}
            index={matchIndex}
            send={send}
            serverNow={serverNow}
            canVote={game.participants.includes(lobby.you)}
          />
        )}
        {phase.kind === 'results' && <Champion game={game} nameOf={nameOf} />}
        {game.matches.length > 0 && <BracketOverview game={game} current={matchIndex} />}

        {isHost && (
          <div className="host-actions">
            {phase.kind !== 'collecting' && phase.kind !== 'results' && (
              <button className="btn" onClick={() => send({ t: 'skip' })}>
                {phase.kind === 'playing'
                  ? phase.side === 'a'
                    ? 'Skip to song B'
                    : 'Skip to the vote'
                  : phase.kind === 'voting'
                    ? 'Close the vote'
                    : 'Next match'}
              </button>
            )}
            {phase.kind === 'results' ? (
              <>
                <button className="btn primary" onClick={() => send({ t: 'startGame' })}>
                  Play again
                </button>
                <button className="btn" onClick={() => send({ t: 'endGame' })}>
                  Back to lobby
                </button>
              </>
            ) : (
              <button className="btn ghost" onClick={() => send({ t: 'endGame' })}>
                End game
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Every song but the champion loses exactly one match (byes aren't matches). */
const totalMatches = (game: BracketGameView) => game.songs.length - 1;

function scoreRows(lobby: LobbyView, game: BracketGameView, match?: BracketMatchView): ScoreRow[] {
  const p = game.phase;
  const status = (id: string): PlayerStatus | undefined => {
    const away = presenceStatus(lobby, id);
    if (away) return away;
    if (p.kind === 'collecting') {
      const ready =
        game.settings.source === 'picks'
          ? game.lockedIn.includes(id)
          : game.entries[id]?.status === 'ready';
      return ready ? { label: 'Ready', tone: 'done' } : { label: 'Choosing', tone: 'waiting' };
    }
    if (match && (p.kind === 'playing' || p.kind === 'voting')) {
      return match.votedIds.includes(id)
        ? { label: 'Voted', tone: 'done' }
        : { label: 'Deciding', tone: 'waiting' };
    }
    return undefined;
  };
  return game.participants.map((id) => ({ id, score: '', status: status(id) }));
}

/* ------------------------------------------------------------------------------------------------
 * Collecting songs
 * --------------------------------------------------------------------------------------------- */

function Collecting({
  lobby,
  game,
  send,
  nameOf,
}: {
  lobby: LobbyView;
  game: BracketGameView;
  send: (msg: ClientMessage) => void;
  nameOf: NameOf;
}) {
  const n = game.settings.songsPerPlayer;
  const songs = `${n} song${n === 1 ? '' : 's'}`;
  if (game.settings.source === 'picks') {
    return (
      <Submitting
        lobby={lobby}
        game={{ ...game, settings: { picksPerPlayer: n } }}
        send={send}
        nameOf={nameOf}
        intro={`Pick ${songs} for the bracket. Nobody finds out who brought what until the champion is crowned.`}
      />
    );
  }
  const present = new Set(lobby.players.map((p) => p.id));
  const others = game.participants.filter((id) => present.has(id));
  const anyReady = others.some((id) => game.entries[id]?.status === 'ready');
  const isHost = lobby.hostId === lobby.you;
  return (
    <>
      {game.participants.includes(lobby.you) && (
        <PlaylistForm
          entry={game.entries[lobby.you]}
          send={send}
          title="Your playlist"
          blurb={`Pick a recent one or paste a public Spotify playlist, album or YouTube Music playlist. ${songs} from it go into the bracket, at random.`}
        />
      )}
      <section className="card">
        <h2>Playlists</h2>
        <ul className="entry-list">
          {others.map((id) => {
            const e = game.entries[id];
            return (
              <li key={id}>
                <span className={`dot ${e?.status === 'ready' ? 'on' : ''}`} aria-hidden />
                <PlayerAvatar id={id} />
                <span className="player-name">{nameOf(id)}</span>
                <span className="muted small entry-status">
                  {!e
                    ? 'Choosing…'
                    : e.status === 'loading'
                      ? 'Loading…'
                      : e.status === 'error'
                        ? 'Needs another link'
                        : 'Ready'}
                </span>
              </li>
            );
          })}
        </ul>
        <p className="hint">The bracket starts when everyone’s playlist is ready.</p>
        {isHost && anyReady && (
          <button className="btn" onClick={() => send({ t: 'skip' })}>
            Start with what we’ve got
          </button>
        )}
      </section>
    </>
  );
}

/* ------------------------------------------------------------------------------------------------
 * A match
 * --------------------------------------------------------------------------------------------- */

function SongCard({
  track,
  label,
  state,
}: {
  track: Track;
  label: string;
  state: 'idle' | 'playing' | 'won' | 'lost';
}) {
  return (
    <div className={`song-card ${state}`}>
      <span className="song-card-label">
        {label}
        {state === 'playing' && <span className="badge">Now playing</span>}
        {state === 'won' && <span className="badge">Advances</span>}
      </span>
      {track.artworkUrl ? (
        <img className="artwork" src={track.artworkUrl} alt="" width={120} height={120} />
      ) : (
        <div className="artwork placeholder" />
      )}
      <p className="track-title">{track.title}</p>
      <p className="muted small">{track.artists.join(', ')}</p>
    </div>
  );
}

function Match({
  game,
  match,
  index,
  send,
  serverNow,
  canVote,
}: {
  game: BracketGameView;
  match: BracketMatchView;
  index: number;
  send: (msg: ClientMessage) => void;
  serverNow: () => number;
  canVote: boolean;
}) {
  const now = useNow(serverNow);
  const p = game.phase;
  const a = game.songs[match.a]!;
  const b = game.songs[match.b!]!;
  const playingSide = p.kind === 'playing' ? p.side : null;
  const decided = match.winner !== null;
  const stateOf = (side: Side) =>
    decided ? (match.winner === side ? 'won' : 'lost') : playingSide === side ? 'playing' : 'idle';
  const vote = (side: Side) => send({ t: 'bracketVote', match: index, side });
  const status =
    p.kind === 'playing'
      ? p.side === 'a'
        ? 'Song A first. You can vote any time.'
        : 'Now song B. Change your vote if you like.'
      : p.kind === 'voting'
        ? `Last call: ${Math.max(0, Math.ceil((p.until - now) / 1000))}s to vote`
        : decided
          ? match.coinFlip
            ? `A tie, ${match.tally?.a ?? 0}–${match.tally?.b ?? 0}. A coin flip decided it.`
            : `${match.winner === 'a' ? a.title : b.title} wins, ${Math.max(match.tally?.a ?? 0, match.tally?.b ?? 0)}–${Math.min(match.tally?.a ?? 0, match.tally?.b ?? 0)}.`
          : '';

  return (
    <>
      <section className="card">
        <div className="bracket-match">
          <SongCard track={a} label="Song A" state={stateOf('a')} />
          <span className="vs" aria-hidden>
            vs
          </span>
          <SongCard track={b} label="Song B" state={stateOf('b')} />
        </div>
        {p.kind === 'playing' && (
          <>
            <ProgressBar now={now} startsAt={p.startsAt} endsAt={p.endsAt} />
            <SongPlayer
              key={`${index}-${p.side}`}
              track={p.side === 'a' ? a : b}
              startsAt={p.startsAt}
              endsAt={p.endsAt}
              serverNow={serverNow}
              active
            />
          </>
        )}
        <p className="muted center bracket-status" role="status">
          {status}
        </p>
      </section>

      {canVote && (
        <section className="card">
          <h2>Which song advances?</h2>
          <div
            className="guess-grid vote-grid"
            role="radiogroup"
            aria-label="Which song advances"
            onKeyDown={radioGroupKeys}
          >
            {(['a', 'b'] as const).map((side, i) => (
              <button
                key={side}
                type="button"
                role="radio"
                aria-checked={match.myVote === side}
                tabIndex={rovingTabIndex(match.myVote === side, match.myVote != null, i === 0)}
                className={match.myVote === side ? 'on' : ''}
                aria-label={`${side === 'a' ? 'Song A' : 'Song B'}: ${(side === 'a' ? a : b).title}`}
                disabled={decided}
                onClick={() => vote(side)}
              >
                <span className="vote-side">{side === 'a' ? 'Song A' : 'Song B'}</span>
                <span className="vote-title">{(side === 'a' ? a : b).title}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

/* ------------------------------------------------------------------------------------------------
 * The bracket and the champion
 * --------------------------------------------------------------------------------------------- */

function BracketOverview({ game, current }: { game: BracketGameView; current: number | null }) {
  const rounds = Array.from({ length: game.totalRounds }, (_, r) =>
    game.matches.map((m, i) => ({ m, i })).filter(({ m }) => m.round === r),
  );
  const title = (i: number | null) => (i === null ? 'Bye' : (game.songs[i]?.title ?? '?'));
  return (
    <section className="card">
      <h2>The bracket</h2>
      <div className="bracket-rounds">
        {rounds.map((list, r) => (
          <div key={r} className="bracket-round">
            <p className="setting-label">{roundName(r, game.totalRounds)}</p>
            {list.length === 0 ? (
              <p className="muted small">Still to come</p>
            ) : (
              <ul>
                {list.map(({ m, i }) => (
                  <li key={i} className={i === current ? 'bracket-pair now' : 'bracket-pair'}>
                    <span className={m.winner === 'a' ? 'won' : m.winner ? 'lost' : ''}>
                      {title(m.a)}
                    </span>
                    <span
                      className={
                        m.b === null ? 'bye' : m.winner === 'b' ? 'won' : m.winner ? 'lost' : ''
                      }
                    >
                      {title(m.b)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

/** Wins per song (byes don't count). */
function songWins(game: BracketGameView): number[] {
  const wins = game.songs.map(() => 0);
  for (const m of game.matches) {
    if (m.b === null || !m.winner) continue;
    const i = m.winner === 'a' ? m.a : m.b;
    wins[i] = (wins[i] ?? 0) + 1;
  }
  return wins;
}

const pts = (n: number) => `${n} point${n === 1 ? '' : 's'}`;

/** Top three on the podium (second, first, third left to right), everyone else below. */
function Podium({ game, nameOf }: { game: BracketGameView; nameOf: NameOf }) {
  if (!game.ranking || !game.points) return null;
  const top = game.ranking.slice(0, 3);
  const rest = game.ranking.slice(3);
  const order = [top[1], top[0], top[2]];
  const place = (id: string | undefined) => (id ? top.indexOf(id) + 1 : 0);
  return (
    <section className="card">
      <h2>Leaderboard</h2>
      <p className="muted small">+1 point every time one of your songs wins a match.</p>
      <ol className="podium" aria-label="Podium">
        {order.map((id) =>
          id ? (
            <li key={id} className={`podium-step place-${place(id)}`}>
              <PlayerAvatar id={id} />
              <span className="player-name">{nameOf(id)}</span>
              <span className="points">{pts(game.points![id] ?? 0)}</span>
              <span className="podium-block" aria-label={`Place ${place(id)}`}>
                {place(id)}
              </span>
            </li>
          ) : null,
        )}
      </ol>
      {rest.length > 0 && (
        <div className="standings">
          <ol start={4}>
            {rest.map((id, i) => (
              <li key={id}>
                <span className="rank">{i + 4}</span>
                <PlayerAvatar id={id} />
                <span className="player-name">{nameOf(id)}</span>
                <span className="points">{pts(game.points![id] ?? 0)}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

function Champion({ game, nameOf }: { game: BracketGameView; nameOf: NameOf }) {
  if (game.champion === null) return null;
  const champ = game.songs[game.champion]!;
  const owner = game.owners?.[game.champion];
  const wins = songWins(game);
  return (
    <>
      <section className="card champion">
        {champ.artworkUrl ? (
          <img className="artwork" src={champ.artworkUrl} alt="" width={160} height={160} />
        ) : (
          <div className="artwork placeholder" />
        )}
        <div>
          <p className="setting-label">Lobby champion</p>
          <p className="champion-title">{champ.title}</p>
          <p className="muted">{champ.artists.join(', ')}</p>
          {owner && (
            <p className="champion-owner">
              Brought by <strong>{nameOf(owner)}</strong>
            </p>
          )}
        </div>
      </section>
      <Podium game={game} nameOf={nameOf} />
      <section className="card">
        <h2>Who brought what</h2>
        <ul className="track-list">
          {game.songs.map((t, i) => (
            <li key={t.id} className="track-row">
              <div className="track-text">
                <p className="track-title">{t.title}</p>
                <p className="muted small">{t.artists.join(', ')}</p>
              </div>
              <span className="song-owner">
                <span>{game.owners ? nameOf(game.owners[i]!) : ''}</span>
                <span className="muted small">
                  {wins[i] ? `${wins[i]} win${wins[i] === 1 ? '' : 's'}` : 'Out first round'}
                </span>
              </span>
            </li>
          ))}
        </ul>
        {game.seed && <p className="muted small">Seed: {game.seed}</p>}
      </section>
    </>
  );
}

function announce(game: BracketGameView, match?: BracketMatchView): string {
  const p = game.phase;
  if (p.kind === 'results' && game.champion !== null) {
    return `${game.songs[game.champion]!.title} is the champion.`;
  }
  if (!match) return '';
  const title = (i: number | null) => (i === null ? '' : (game.songs[i]?.title ?? ''));
  if (p.kind === 'decided' && match.winner) {
    return `${title(match.winner === 'a' ? match.a : match.b)} advances.`;
  }
  if (p.kind === 'voting') return 'Voting is open.';
  if (p.kind === 'playing') return `Now playing song ${p.side.toUpperCase()}.`;
  return '';
}
