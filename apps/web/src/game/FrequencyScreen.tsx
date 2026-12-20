import { useState } from 'react';
import {
  RANK_SONGS,
  type ClientMessage,
  type FrequencyGameView,
  type FrequencyRoundView,
  type LobbyView,
} from '@aux-royale/shared';
import { radioGroupKeys, rovingTabIndex } from '../a11y';
import { useNow } from '../hooks/useNow';
import { useSecondsUntil } from '../hooks/useSecondsUntil';
import { SongPlayer } from '../player/SongPlayer';
import { Announce, PlaylistForm, ProgressBar } from './GameScreen';
import { plural } from './modes';
import { NextGame } from './NextGame';
import { OnTheTv } from './OnTheTv';
import { PlayerAvatar } from './PlayerAvatar';
import { Scoreboard } from './Scoreboard';
import { presenceStatus, type PlayerStatus, type ScoreRow } from './scoreStatus';
import { SeedControl } from './SeedControl';
import { useRememberMyPlaylist } from './useRememberMyPlaylist';

type NameOf = (id: string) => string;

interface Props {
  lobby: LobbyView;
  game: FrequencyGameView;
  send: (msg: ClientMessage) => void;
  serverNow: () => number;
}

/** "Your" or "Alice’s". */
const whose = (id: string, you: string, nameOf: NameOf) =>
  id === you ? 'Your' : `${nameOf(id)}’s`;

/** Same Frequency: rank five songs, or predict how the judge will. */
export function FrequencyScreen({ lobby, game, send, serverNow }: Props) {
  const { you } = lobby;
  const isHost = lobby.hostId === you;
  const nameOf: NameOf = (id) =>
    id === you ? 'You' : (lobby.players.find((p) => p.id === id)?.name ?? 'Someone who left');
  const phase = game.phase;
  const round = 'round' in phase ? game.rounds.find((r) => r.index === phase.round) : undefined;
  useRememberMyPlaylist(game.entries[you]);

  return (
    <div
      className={`game ${phase.kind === 'results' ? '' : 'with-side'} ${lobby.tvOn ? 'tv-on' : ''}`}
    >
      <Announce text={announce(game, round, you, nameOf)} />
      <header className="game-header">
        <div>
          <p className="muted small">Same Frequency</p>
          <h1 className="game-title">
            {round
              ? round.judgeId === you
                ? 'You’re the judge'
                : `${nameOf(round.judgeId)} is the judge`
              : phase.kind === 'results'
                ? 'The results'
                : 'Bring the music'}
          </h1>
        </div>
        {round && (
          <span className="pill">
            Round {round.number} of {game.totalRounds}
          </span>
        )}
      </header>
      {phase.kind !== 'results' && (
        <Scoreboard rows={scoreRows(lobby, game, round)} you={you} nameOf={nameOf} />
      )}
      <div className="game-main">
        {phase.kind === 'choosing' && (
          <Choosing lobby={lobby} game={game} send={send} nameOf={nameOf} />
        )}
        {round && (
          <Round
            lobby={lobby}
            game={game}
            round={round}
            send={send}
            serverNow={serverNow}
            nameOf={nameOf}
          />
        )}
        {phase.kind === 'results' && (
          <>
            <section className="card final-standings">
              <h2>Final standings</h2>
              <div className="standings">
                <ol>
                  {game.ranking.map((id, i) => (
                    <li key={id} className={id === you ? 'me' : ''}>
                      <span className="rank">{i + 1}</span>
                      <PlayerAvatar id={id} />
                      <span className="player-name">{nameOf(id)}</span>
                      <span className="points">{game.scores[id] ?? 0}</span>
                    </li>
                  ))}
                </ol>
              </div>
            </section>
            <section className="card">
              <h2>Round by round</h2>
              <RoundByRound rounds={game.rounds} nameOf={nameOf} you={you} />
              <SeedControl lobby={lobby} gameSeed={game.seed} send={send} />
            </section>
          </>
        )}

        {isHost && phase.kind === 'results' && <NextGame lobby={lobby} send={send} />}
        {isHost && phase.kind !== 'results' && (
          <div className="host-actions">
            {phase.kind !== 'choosing' && (
              <button className="btn" onClick={() => send({ t: 'skip' })}>
                {phase.kind === 'reveal'
                  ? game.nextJudgeId
                    ? 'Next round'
                    : 'See the results'
                  : phase.song + 1 < RANK_SONGS
                    ? 'Skip song'
                    : 'Skip to reveal'}
              </button>
            )}
            <button className="btn ghost" onClick={() => send({ t: 'endGame' })}>
              End game
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function scoreRows(
  lobby: LobbyView,
  game: FrequencyGameView,
  round?: FrequencyRoundView,
): ScoreRow[] {
  const status = (id: string): PlayerStatus | undefined => {
    const away = presenceStatus(lobby, id);
    if (away) return away;
    if (game.phase.kind === 'choosing') {
      if (game.pickerId && id !== game.pickerId) return undefined;
      const entry = game.entries[id];
      if (entry?.status === 'ready') return { label: 'Ready', tone: 'done' };
      if (entry?.status === 'loading') return { label: 'Loading', tone: 'waiting' };
      return { label: 'Choosing', tone: 'waiting' };
    }
    if (game.phase.kind === 'playing' && round) {
      return round.placedIds.includes(id)
        ? { label: 'Placed', tone: 'done' }
        : { label: 'Deciding', tone: 'waiting' };
    }
    return undefined;
  };
  return game.ranking.map((id) => {
    const earned = round?.reveal?.points[id];
    return {
      id,
      score: String(game.scores[id] ?? 0),
      delta: earned ? String(earned) : undefined,
      status: status(id),
    };
  });
}

/* ------------------------------------------------------------------------------------------------
 * Choosing playlists
 * --------------------------------------------------------------------------------------------- */

function Choosing({ lobby, game, send, nameOf }: Omit<Props, 'serverNow'> & { nameOf: NameOf }) {
  const here = game.participants.filter((id) => lobby.players.some((p) => p.id === id));
  const bringing = game.pickerId ? [game.pickerId] : here;
  const ready = bringing.filter((id) => game.entries[id]?.status === 'ready').length;
  const turns = game.settings.turnsPerPlayer;
  return (
    <>
      {bringing.includes(lobby.you) && (
        <PlaylistForm
          entry={game.entries[lobby.you]}
          send={send}
          title="Your playlist"
          blurb={`Pick a recent one or paste a public Spotify playlist, album or YouTube Music playlist. ${
            game.pickerId
              ? 'Every round draws its five songs from it at random.'
              : `${RANK_SONGS * turns} songs from it come up when you’re the judge.`
          }`}
        />
      )}
      <section className="card">
        <h2>
          Ready <span className="muted">{ready}</span>
          <span className="muted"> / {bringing.length}</span>
        </h2>
        <ul className="entry-list">
          {bringing.map((id) => {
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
                      ? e.need
                        ? `Matching songs… ${e.matched ?? 0}/${e.need}`
                        : 'Loading…'
                      : e.status === 'error'
                        ? 'Needs another link'
                        : e.playlist.name}
                </span>
              </li>
            );
          })}
        </ul>
        {lobby.hostId === lobby.you && ready > 0 && ready < bringing.length && (
          <>
            <button className="btn" onClick={() => send({ t: 'skip' })}>
              Start without the rest
            </button>
            <p className="hint">Anyone without a playlist still predicts, but never judges.</p>
          </>
        )}
      </section>
    </>
  );
}

/* ------------------------------------------------------------------------------------------------
 * A round
 * --------------------------------------------------------------------------------------------- */

function Round({
  lobby,
  game,
  round,
  send,
  serverNow,
  nameOf,
}: Props & { round: FrequencyRoundView; nameOf: NameOf }) {
  const { phase, nextJudgeId: next } = game;
  const { you } = lobby;
  const now = useNow(serverNow);
  // Changes exactly on each second, in step with the count-in clicks.
  const startIn = useSecondsUntil(phase.kind === 'playing' ? phase.startsAt : 0, serverNow);
  if (phase.kind !== 'playing' && phase.kind !== 'reveal') return null;
  const playing = phase.kind === 'playing';
  if (lobby.tvOn && !playing) {
    return <OnTheTv>{whose(round.judgeId, you, nameOf)} order is up on the TV.</OnTheTv>;
  }
  const song = playing ? phase.song : RANK_SONGS - 1;
  const track = round.songs[song]!;
  const left = Math.max(0, Math.ceil(((playing ? phase.endsAt : phase.until) - now) / 1000));
  const time = playing
    ? startIn > 0
      ? `Starting in ${startIn}`
      : `${left}s left`
    : `${next ? (next === you ? 'You judge next' : `${nameOf(next)} judges next`) : 'Results'} in ${left}s`;

  return (
    <>
      {!lobby.tvOn && (
        <section className="card now-playing">
          <p className="owner-line">
            Song {song + 1} of {RANK_SONGS}
          </p>
          <div className="track">
            {track.artworkUrl ? (
              <img className="artwork" src={track.artworkUrl} alt="" width={96} height={96} />
            ) : (
              <div className="artwork placeholder" />
            )}
            <div className="track-text">
              <p className="track-title">{track.title}</p>
              <p className="muted">{track.artists.join(', ')}</p>
              <p className="muted small">{time}</p>
            </div>
          </div>
          {/* Stays through the reveal (full), and so does the music. */}
          {playing ? (
            <ProgressBar now={now} startsAt={phase.startsAt} endsAt={phase.endsAt} />
          ) : (
            <ProgressBar now={1} startsAt={0} endsAt={1} />
          )}
          <SongPlayer
            key={`${round.index}-${song}`}
            track={track}
            startsAt={playing ? phase.startsAt : 0}
            endsAt={playing ? phase.endsAt : 0}
            serverNow={serverNow}
            active={playing}
          />
        </section>
      )}
      {!playing ? (
        <FrequencyReveal round={round} nameOf={nameOf} you={you} />
      ) : round.canPlace ? (
        <RankPad
          key={round.index}
          round={round}
          current={phase.song}
          title={
            round.judgeId === you
              ? 'How do you rank them?'
              : `How will ${nameOf(round.judgeId)} rank them?`
          }
          send={send}
        />
      ) : (
        <section className="card">
          <p className="center">You joined after this game started, so sit back and listen.</p>
        </section>
      )}
    </>
  );
}

/**
 * Five spots, favorite first. Tapping a number puts the song that's playing there; tapping a song
 * in the list picks it up to move instead, until it's tapped again or the next song starts. The spots are always all shown, so nothing jumps.
 */
function RankPad({
  round,
  current,
  title,
  send,
}: {
  round: FrequencyRoundView;
  current: number;
  title: string;
  send: (msg: ClientMessage) => void;
}) {
  // An earlier song being moved. Only counts during the song it was picked up in.
  const [moving, setMoving] = useState<{ song: number; during: number } | null>(null);
  const song = moving?.during === current ? moving.song : current;
  const spot = round.mine.indexOf(song);
  const missed = round.songs.map((_, i) => i).filter((i) => i < current && !round.mine.includes(i));
  const pickUp = (s: number) => setMoving(s === song ? null : { song: s, during: current });

  return (
    <section className="card">
      <h2>{title}</h2>
      <p className="rank-prompt">
        <span className="muted">Where does it go?</span> <strong>{round.songs[song]!.title}</strong>
      </p>
      <div
        className="rating-pad spot-pad"
        role="radiogroup"
        aria-label={`Spot for ${round.songs[song]!.title}, 1 is the favorite`}
        onKeyDown={radioGroupKeys}
      >
        {round.mine.map((_, i) => (
          <button
            key={i}
            type="button"
            role="radio"
            aria-checked={spot === i}
            tabIndex={rovingTabIndex(spot === i, spot !== -1, i === 0)}
            className={spot === i ? 'on' : ''}
            onClick={() => send({ t: 'placeSong', round: round.index, song, spot: i })}
          >
            {i + 1}
          </button>
        ))}
      </div>
      <ol className="rank-list" aria-label="Your order, favorite first">
        {round.mine.map((s, i) => (
          <li key={i}>
            <span className="rank">{i + 1}</span>
            {s === null ? (
              <span className="rank-empty muted">Empty</span>
            ) : (
              <SongRow
                title={round.songs[s]!.title}
                on={s === song}
                playing={s === current}
                onClick={() => pickUp(s)}
              />
            )}
          </li>
        ))}
      </ol>
      {missed.length > 0 && (
        <>
          <h3 className="setting-label">Not placed yet</h3>
          <ul className="rank-list">
            {missed.map((s) => (
              <li key={s}>
                <SongRow title={round.songs[s]!.title} on={s === song} onClick={() => pickUp(s)} />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function SongRow({
  title,
  on,
  playing = false,
  onClick,
}: {
  title: string;
  /** The numbers above place this song. */
  on: boolean;
  playing?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className="rank-song" aria-pressed={on} onClick={onClick}>
      <span className="track-title">{title}</span>
      <span className="muted small">{on ? (playing ? 'Playing' : 'Done') : 'Move'}</span>
    </button>
  );
}

/**
 * The judge's order, with the spot each player predicted for every song. On the TV the scoreboard
 * beside it already lists the points.
 */
export function FrequencyReveal({
  round,
  nameOf,
  you,
  onTv = false,
}: {
  onTv?: boolean;
  round: FrequencyRoundView;
  nameOf: NameOf;
  you: string;
}) {
  if (!round.reveal) return null;
  const { order, guesses, points, closest } = round.reveal;
  const judge = nameOf(round.judgeId);
  if (!order) {
    return (
      <section className="card">
        <h2>No order this round</h2>
        <p className="muted">{judge} didn’t place any songs, so nobody scores.</p>
      </section>
    );
  }
  // You first, then best to worst.
  const players = Object.keys(guesses).sort(
    (a, b) => Number(b === you) - Number(a === you) || points[b]! - points[a]!,
  );
  return (
    <section className="card">
      <div className="reveal-head">
        <h2>{whose(round.judgeId, you, nameOf)} order</h2>
        {closest.length > 0 && (
          <p className="rank-closest">
            <span className="muted">Closest:</span> {closest.map(nameOf).join(', ')}
          </p>
        )}
      </div>
      {/* Scrolls sideways when a full lobby doesn't fit on a phone. */}
      <div className="rank-scroll" tabIndex={0} role="group" aria-label="Everyone’s predictions">
        <table className="rank-table">
          <colgroup>
            <col className="rank-col-spot" />
            <col className="rank-col-song" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col" colSpan={2}>
                <span className="sr-only">Song</span>
              </th>
              {players.map((id) => (
                <th key={id} scope="col">
                  <PlayerAvatar id={id} />
                  <span className="rank-name">{nameOf(id)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {order.map((song, spot) => (
              <tr key={song}>
                <td className="rank">{spot + 1}</td>
                <th scope="row">
                  <span className="track-title">{round.songs[song]!.title}</span>
                  <span className="muted small">{round.songs[song]!.artists.join(', ')}</span>
                </th>
                {players.map((id) => {
                  const guess = guesses[id]!.indexOf(song);
                  return (
                    <td key={id} className={guess === spot ? 'exact' : ''}>
                      {guess + 1}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          {!onTv && (
            <tfoot>
              <tr>
                <th scope="row" colSpan={2}>
                  Points
                </th>
                {players.map((id) => (
                  <td key={id}>+{points[id]}</td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {players.length === 0 && <p className="muted">Nobody made a prediction.</p>}
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Results
 * --------------------------------------------------------------------------------------------- */

/** Who came closest to each judge, with the judge's order when there's room (`brief` leaves it out). */
export function RoundByRound({
  rounds,
  nameOf,
  you,
  brief = false,
}: {
  rounds: FrequencyRoundView[];
  brief?: boolean;
  nameOf: NameOf;
  you: string;
}) {
  return (
    <ul className="round-list">
      {rounds.map((r) => {
        const best = r.reveal?.closest ?? [];
        return (
          <li key={r.index}>
            <p className="picks-owner">
              {whose(r.judgeId, you, nameOf)} order{' '}
              <span className="muted small">
                {best.length > 0
                  ? `${best.map(nameOf).join(', ')} came closest, ${plural(r.reveal!.points[best[0]!]!, 'point')}`
                  : 'Nobody scored'}
              </span>
            </p>
            {!brief && r.reveal?.order && (
              <ol className="round-order">
                {r.reveal.order.map((song) => (
                  <li key={song}>
                    {r.songs[song]!.title}{' '}
                    <span className="muted">{r.songs[song]!.artists.join(', ')}</span>
                  </li>
                ))}
              </ol>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function announce(
  game: FrequencyGameView,
  round: FrequencyRoundView | undefined,
  you: string,
  nameOf: NameOf,
): string {
  const p = game.phase;
  if (p.kind === 'playing' && round) {
    const t = round.songs[p.song]!;
    const judge = round.judgeId === you ? 'You are the judge' : `${nameOf(round.judgeId)} judges`;
    return `${p.song === 0 ? `Round ${round.number} of ${game.totalRounds}. ${judge}. ` : ''}Song ${p.song + 1} of ${RANK_SONGS}: ${t.title} by ${t.artists.join(', ')}.`;
  }
  if (p.kind === 'reveal' && round?.reveal) {
    const { closest, points } = round.reveal;
    const mine = points[you];
    return `The order is in. ${closest.length ? `Closest: ${closest.map(nameOf).join(' and ')}.` : 'Nobody scored.'}${mine === undefined ? '' : ` You scored ${mine}.`}`;
  }
  if (p.kind === 'results' && game.ranking[0]) {
    const top = nameOf(game.ranking[0]);
    return `Game over. ${top === 'You' ? 'You win' : `${top} wins`}.`;
  }
  return '';
}
