import { useState } from 'react';
import {
  LOBBY_CODE_LENGTH,
  RANK_SONGS,
  roundName,
  SPECTATOR_ID,
  type BracketGameView,
  type FrequencyGameView,
  type LobbyView,
  type RateGameView,
  type Track,
  standingsChange,
  type WhoGameView,
} from '@aux-royale/shared';
import { Podium, SongOwners } from '../game/BracketScreen';
import { FrequencyReveal, RoundByRound } from '../game/FrequencyScreen';
import { GameDetails } from '../game/GameDetails';
import {
  AwardsSummary,
  HeartBurst,
  ProgressBar,
  RateReveal,
  SongRatings,
} from '../game/GameScreen';
import { matchStatus } from '../game/matchStatus';
import { ModeIcon } from '../game/ModeIcon';
import { MODES } from '../game/modes';
import { PlayerAvatar, PlayersProvider } from '../game/PlayerAvatar';
import { SongBySong, WhoReveal } from '../game/WhoScreen';
import { useLobby } from '../hooks/useLobby';
import { tvSessionKey } from '../net/lobbyConnection';
import { useNow } from '../hooks/useNow';
import { useSecondsUntil } from '../hooks/useSecondsUntil';
import { unlockAudio } from '../player/audio';
import { SongPlayer } from '../player/SongPlayer';
import { navigate } from '../router';

/**
 * TV mode: a screen for the room (TV, laptop, projector) that shows the game big and plays the
 * music, while everyone plays on their phones. It watches without a seat, so it only ever sees
 * what every player can see.
 */
export function TvPage({ code }: { code: string }) {
  const [started, setStarted] = useState(false);
  // The host's link carries the key after the #. On another device it's typed in by hand. A TV
  // that was already let in doesn't need it again.
  const [key, setKey] = useState(() => location.hash.slice(1).toUpperCase());
  const [needsKey] = useState(() => !key && !sessionStorage.getItem(tvSessionKey(code)));
  // Only a started TV joins the lobby: players' devices go quiet when it does, so it has to be
  // able to play sound by then.
  if (started) return <TvScreen code={code} tvKey={key} />;
  const start = () => {
    // This tap lets the browser play sound; fullscreen is a bonus where allowed.
    unlockAudio();
    void document.documentElement.requestFullscreen?.().catch(() => {});
    // The key is for the host, not for everyone looking at this screen's address bar.
    history.replaceState(null, '', location.pathname);
    setStarted(true);
  };
  return (
    <main className="tv tv-center">
      <p className="tv-kicker">Aux Royale · TV mode</p>
      <h1 className="tv-title">Lobby {code}</h1>
      <p className="tv-message">
        Shows the game big and plays the music. Everyone’s phones become the controllers.
      </p>
      <form
        className="tv-start"
        onSubmit={(e) => {
          e.preventDefault();
          start();
        }}
      >
        {needsKey && (
          <label className="field">
            <span>TV code (the host can see it in the lobby)</span>
            <input
              value={key}
              onChange={(e) => setKey(e.target.value.trim().toUpperCase())}
              maxLength={LOBBY_CODE_LENGTH}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              required
            />
          </label>
        )}
        <button className="btn primary big">Start TV mode</button>
      </form>
    </main>
  );
}

function TvScreen({ code, tvKey }: { code: string; tvKey: string }) {
  const { status, lobby, error, serverNow } = useLobby(code, 'TV', tvKey);

  if (status.kind === 'closed') {
    return (
      <main className="tv tv-center">
        <p className="tv-message">
          {status.reason === 'tv_denied'
            ? (error ?? 'Only the host can start TV mode.')
            : 'This lobby has closed.'}
        </p>
        <button className="btn" onClick={() => navigate('/')}>
          Back to home
        </button>
      </main>
    );
  }

  if (!lobby) {
    return (
      <main className="tv tv-center">
        <p className="tv-message">Connecting…</p>
      </main>
    );
  }

  return (
    <PlayersProvider players={lobby.players}>
      <main className="tv">
        <TvTop code={code} />
        <TvBody lobby={lobby} serverNow={serverNow} />
      </main>
    </PlayersProvider>
  );
}

function TvTop({ code }: { code: string }) {
  return (
    <header className="tv-top">
      <span className="tv-brand">Aux Royale</span>
      <span className="tv-join">
        Join at {location.host}/<strong>{code}</strong>
      </span>
    </header>
  );
}

type NameOf = (id: string) => string;

/** Best-rated songs listed at the end: what fits on a screen nobody can scroll. */
const TOP_SONGS = 8;
/** The same for Same Frequency rounds. */
const TOP_ROUNDS = 6;

function TvBody({ lobby, serverNow }: { lobby: LobbyView; serverNow: () => number }) {
  const nameOf: NameOf = (id) => lobby.players.find((p) => p.id === id)?.name ?? 'Someone who left';
  const game = lobby.game;
  if (!game) {
    return (
      <div className="tv-with-scores">
        <section className="tv-stage">
          <div className="tv-game">
            <ModeIcon type={lobby.gameType} />
            <div>
              <p className="tv-kicker">Up next</p>
              <h1 className="tv-title">{MODES[lobby.gameType].name}</h1>
            </div>
          </div>
          <p className="tv-message">{MODES[lobby.gameType].tagline}</p>
          <GameDetails lobby={lobby} />
        </section>
        <section className="tv-stage">
          <h2>Players ({lobby.players.length})</h2>
          <PlayerGrid ids={lobby.players.map((p) => p.id)} nameOf={nameOf} />
          <p className="tv-message">Waiting for the host to start</p>
        </section>
      </div>
    );
  }
  if (game.type === 'rate-playlist')
    return <TvRate game={game} nameOf={nameOf} serverNow={serverNow} />;
  if (game.type === 'who-picked')
    return <TvWho game={game} nameOf={nameOf} serverNow={serverNow} />;
  if (game.type === 'same-frequency')
    return <TvFrequency game={game} nameOf={nameOf} serverNow={serverNow} />;
  return <TvBracket game={game} nameOf={nameOf} serverNow={serverNow} />;
}

/* ------------------------------------------------------------------------------------------------
 * Pieces
 * --------------------------------------------------------------------------------------------- */

function PlayerGrid({
  ids,
  nameOf,
  done,
}: {
  ids: string[];
  nameOf: NameOf;
  /** Who's finished (voted, ready…): shown highlighted. */
  done?: (id: string) => boolean;
}) {
  return (
    <ul className="tv-players">
      {ids.map((id) => (
        <li key={id} className={done?.(id) ? 'done' : done ? 'waiting' : ''}>
          <PlayerAvatar id={id} />
          <span>{nameOf(id)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Big song: art, title, artist, countdown or progress, and the music. */
function TvSong({
  track,
  kicker,
  playing,
  serverNow,
  hearts = 0,
  children,
}: {
  hearts?: number;
  track: Track;
  kicker: string;
  playing: { startsAt: number; endsAt: number } | null;
  serverNow: () => number;
  children?: React.ReactNode;
}) {
  const now = useNow(serverNow);
  const startIn = useSecondsUntil(playing?.startsAt ?? 0, serverNow);
  return (
    <section className={`tv-stage ${playing ? '' : 'tv-revealed'}`}>
      <div className="tv-song">
        {track.artworkUrl ? (
          <img className="tv-art" src={track.artworkUrl} alt="" />
        ) : (
          <div className="tv-art placeholder" />
        )}
        <div className="tv-song-text">
          <p className="tv-kicker">{kicker}</p>
          <h1 className="tv-title">{track.title}</h1>
          <p className="tv-artist">{track.artists.join(', ')}</p>
          {/* Always one line of the same size, so nothing moves when the count-in ends. */}
          {playing && (
            <p className={`tv-time ${startIn > 0 ? 'counting' : ''}`}>
              {startIn > 0
                ? `Starting in ${startIn}`
                : `${Math.max(0, Math.ceil((playing.endsAt - now) / 1000))}s left`}
            </p>
          )}
        </div>
      </div>
      {playing ? (
        <ProgressBar now={now} startsAt={playing.startsAt} endsAt={playing.endsAt} />
      ) : (
        <ProgressBar now={1} startsAt={0} endsAt={1} />
      )}
      <SongPlayer
        track={track}
        startsAt={playing?.startsAt ?? 0}
        endsAt={playing?.endsAt ?? 0}
        serverNow={serverNow}
        active={playing !== null}
      />
      {children}
      <HeartBurst count={hearts} />
    </section>
  );
}

/**
 * The running scores, beside the song: who has voted while it plays, then what the song changed.
 * Rows slide from their old place to the new one.
 */
function TvScoreboard({
  game,
  nameOf,
  votedIds,
  hidden = false,
}: {
  game: RateGameView | WhoGameView | FrequencyGameView;
  nameOf: NameOf;
  votedIds: string[];
  /** Scores stay secret until the end. */
  hidden?: boolean;
}) {
  const playing = game.phase.kind === 'playing';
  const changes = game.previous ? standingsChange(game.previous, game) : null;
  return (
    <aside className="tv-stage tv-scoreboard" aria-labelledby="tv-scoreboard-title">
      <h2 id="tv-scoreboard-title">Scoreboard</h2>
      <ol>
        {game.ranking.map((id, i) => {
          const { points = 0, places = 0 } = changes?.[id] ?? {};
          const voted = playing && votedIds.includes(id);
          return (
            <li
              key={id}
              className={places ? 'moved' : ''}
              style={{ '--places': places } as React.CSSProperties}
            >
              <span className="tv-rank">{i + 1}</span>
              <PlayerAvatar id={id} />
              <span className="tv-name">{nameOf(id)}</span>
              {voted && (
                <span className="tv-voted" role="img" aria-label="Voted">
                  ✓
                </span>
              )}
              {places !== 0 && (
                <span
                  className={`tv-places ${places > 0 ? 'up' : 'down'}`}
                  role="img"
                  aria-label={`${places > 0 ? 'Up' : 'Down'} ${Math.abs(places)}`}
                >
                  {places > 0 ? '▲' : '▼'} {Math.abs(places)}
                </span>
              )}
              {points !== 0 && (
                <span className={`tv-gain ${points > 0 ? 'up' : 'down'}`}>
                  {points > 0 ? '+' : '−'}
                  {Math.abs(points)}
                </span>
              )}
              <span className="tv-score">{hidden ? '–' : (game.scores[id] ?? 0)}</span>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}

function Standings({
  ranking,
  scores,
  nameOf,
}: {
  ranking: string[];
  scores: Record<string, number>;
  nameOf: NameOf;
}) {
  return (
    <section className="tv-stage">
      <h1 className="tv-title">Final standings</h1>
      <ol className="tv-standings">
        {ranking.map((id, i) => (
          <li key={id}>
            <span className="tv-rank">{i + 1}</span>
            <PlayerAvatar id={id} />
            <span className="tv-name">{nameOf(id)}</span>
            <span className="tv-score">{scores[id] ?? 0}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Collecting({
  title,
  ids,
  ready,
  nameOf,
}: {
  title: string;
  ids: string[];
  ready: (id: string) => boolean;
  nameOf: NameOf;
}) {
  return (
    <section className="tv-stage tv-center">
      <h1 className="tv-title">{title}</h1>
      <p className="tv-message">
        {ids.filter(ready).length} of {ids.length} ready
      </p>
      <PlayerGrid ids={ids} nameOf={nameOf} done={ready} />
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Games
 * --------------------------------------------------------------------------------------------- */

function TvRate({
  game,
  nameOf,
  serverNow,
}: {
  game: RateGameView;
  nameOf: NameOf;
  serverNow: () => number;
}) {
  const p = game.phase;
  if (p.kind === 'choosing') {
    const ids = game.pickerId ? [game.pickerId] : game.participants;
    return (
      <Collecting
        title={
          game.pickerId ? `${nameOf(game.pickerId)} is choosing a playlist` : 'Choosing playlists'
        }
        ids={ids}
        ready={(id) => game.entries[id]?.status === 'ready'}
        nameOf={nameOf}
      />
    );
  }
  if (p.kind === 'results') {
    return (
      <div className="tv-results">
        <Standings ranking={game.ranking} scores={game.scores} nameOf={nameOf} />
        <div className="tv-column">
          <section className="tv-stage">
            <h2>{game.rounds.length > TOP_SONGS ? 'Top songs' : 'The songs'}</h2>
            <SongRatings game={game} nameOf={nameOf} you={SPECTATOR_ID} limit={TOP_SONGS} />
          </section>
          {game.streaks && <AwardsSummary game={game} nameOf={nameOf} />}
        </div>
      </div>
    );
  }
  const round = game.rounds.find((r) => r.index === p.index);
  if (!round) return null;
  const playing = p.kind === 'playing' ? { startsAt: p.startsAt, endsAt: p.endsAt } : null;
  const source =
    game.settings.playlistMode === 'turns'
      ? `${nameOf(round.ownerId)}’s pick`
      : game.playlist?.name;
  const kicker = [`Song ${round.number} of ${game.totalRounds}`, source]
    .filter(Boolean)
    .join(' · ');
  return (
    <div className="tv-with-scores">
      <TvSong
        key={round.index}
        track={round.track}
        kicker={kicker}
        playing={playing}
        serverNow={serverNow}
        hearts={round.heartIds.length}
      >
        {p.kind === 'reveal' && (
          <RateReveal game={game} round={round} nameOf={nameOf} you={SPECTATOR_ID} onTv />
        )}
      </TvSong>
      <TvScoreboard game={game} nameOf={nameOf} votedIds={round.votedIds} />
    </div>
  );
}

function TvWho({
  game,
  nameOf,
  serverNow,
}: {
  game: WhoGameView;
  nameOf: NameOf;
  serverNow: () => number;
}) {
  const p = game.phase;
  if (p.kind === 'submitting') {
    return (
      <Collecting
        title="Everyone’s picking songs"
        ids={game.participants}
        ready={(id) => game.lockedIn.includes(id)}
        nameOf={nameOf}
      />
    );
  }
  if (p.kind === 'results') {
    return (
      <div className="tv-results">
        <Standings ranking={game.ranking} scores={game.scores} nameOf={nameOf} />
        <SongBySong game={game} nameOf={nameOf} you={SPECTATOR_ID} />
      </div>
    );
  }
  const round = game.rounds[p.index];
  if (!round) return null;
  const playing = p.kind === 'playing' ? { startsAt: p.startsAt, endsAt: p.endsAt } : null;
  return (
    <div className="tv-with-scores">
      <TvSong
        key={round.index}
        track={round.track}
        kicker={`Song ${round.index + 1} of ${game.totalRounds} · Who picked it?`}
        playing={playing}
        serverNow={serverNow}
      >
        {p.kind === 'reveal' && <WhoReveal round={round} nameOf={nameOf} you={SPECTATOR_ID} />}
      </TvSong>
      <TvScoreboard
        game={game}
        nameOf={nameOf}
        votedIds={round.votedIds}
        hidden={game.settings.revealAt === 'end'}
      />
    </div>
  );
}

function TvFrequency({
  game,
  nameOf,
  serverNow,
}: {
  game: FrequencyGameView;
  nameOf: NameOf;
  serverNow: () => number;
}) {
  const p = game.phase;
  if (p.kind === 'choosing') {
    return (
      <Collecting
        title={
          game.pickerId ? `${nameOf(game.pickerId)} is choosing a playlist` : 'Choosing playlists'
        }
        ids={game.pickerId ? [game.pickerId] : game.participants}
        ready={(id) => game.entries[id]?.status === 'ready'}
        nameOf={nameOf}
      />
    );
  }
  if (p.kind === 'results') {
    // Long games: the rounds with the best predictions, without the songs.
    const best = (r: FrequencyGameView['rounds'][number]) =>
      Math.max(0, ...Object.values(r.reveal?.points ?? {}));
    const long = game.rounds.length > TOP_ROUNDS;
    const rounds = long
      ? [...game.rounds].sort((a, b) => best(b) - best(a)).slice(0, TOP_ROUNDS)
      : game.rounds;
    return (
      <div className="tv-results">
        <Standings ranking={game.ranking} scores={game.scores} nameOf={nameOf} />
        <section className="tv-stage">
          <h2>{long ? 'Best predictions' : 'Round by round'}</h2>
          <RoundByRound
            rounds={rounds}
            nameOf={nameOf}
            you={SPECTATOR_ID}
            brief={game.rounds.length > 2}
          />
        </section>
      </div>
    );
  }
  const round = game.rounds.find((r) => r.index === p.round);
  if (!round) return null;
  const playing = p.kind === 'playing' ? { startsAt: p.startsAt, endsAt: p.endsAt } : null;
  const song = p.kind === 'playing' ? p.song : RANK_SONGS - 1;
  const judge = nameOf(round.judgeId);
  const detail =
    p.kind === 'reveal' && game.nextJudgeId
      ? `${nameOf(game.nextJudgeId)} judges next`
      : `Song ${song + 1} of ${RANK_SONGS}`;
  return (
    <div className="tv-with-scores">
      <TvSong
        key={`${round.index}-${song}`}
        track={round.songs[song]!}
        kicker={`Round ${round.number} of ${game.totalRounds} · ${detail}`}
        playing={playing}
        serverNow={serverNow}
      >
        {p.kind === 'playing' ? (
          <>
            <h2>How will {judge} rank them?</h2>
            {/* All five places are there from the start, so the screen never jumps. */}
            <ol className="tv-lineup" aria-label="Songs this round">
              {Array.from({ length: RANK_SONGS }, (_, i) => {
                const t = round.songs[i];
                return (
                  <li key={i} className={i === song ? 'playing' : ''}>
                    {t?.artworkUrl ? (
                      <img src={t.artworkUrl} alt="" />
                    ) : (
                      <span className="tv-lineup-art">{t ? '' : i + 1}</span>
                    )}
                    <span className="tv-lineup-title">{t?.title ?? '\u00a0'}</span>
                  </li>
                );
              })}
            </ol>
          </>
        ) : (
          <FrequencyReveal round={round} nameOf={nameOf} you={SPECTATOR_ID} onTv />
        )}
      </TvSong>
      <TvScoreboard game={game} nameOf={nameOf} votedIds={round.placedIds} />
    </div>
  );
}

function TvBracket({
  game,
  nameOf,
  serverNow,
}: {
  game: BracketGameView;
  nameOf: NameOf;
  serverNow: () => number;
}) {
  const p = game.phase;
  const now = useNow(serverNow);
  const startIn = useSecondsUntil(p.kind === 'playing' ? p.startsAt : 0, serverNow);
  if (p.kind === 'collecting') {
    return (
      <Collecting
        title={
          game.settings.source === 'picks' ? 'Everyone’s picking bangers' : 'Bringing playlists'
        }
        ids={game.participants}
        ready={(id) =>
          game.settings.source === 'picks'
            ? game.lockedIn.includes(id)
            : game.entries[id]?.status === 'ready'
        }
        nameOf={nameOf}
      />
    );
  }
  if (p.kind === 'results') {
    const champ = game.champion !== null ? game.songs[game.champion] : undefined;
    return (
      <>
        {champ && (
          <section className="tv-stage">
            <div className="tv-song">
              {champ.artworkUrl ? (
                <img className="tv-art" src={champ.artworkUrl} alt="" />
              ) : (
                <div className="tv-art placeholder" />
              )}
              <div className="tv-song-text">
                <p className="tv-kicker">Lobby champion</p>
                <h1 className="tv-title">{champ.title}</h1>
                <p className="tv-artist">{champ.artists.join(', ')}</p>
                {game.owners && (
                  <p className="tv-message">Brought by {nameOf(game.owners[game.champion!]!)}</p>
                )}
              </div>
            </div>
          </section>
        )}
        <div className="tv-results">
          <Podium game={game} nameOf={nameOf} />
          <section className="card">
            <h2>Who brought what</h2>
            <SongOwners game={game} nameOf={nameOf} />
          </section>
        </div>
      </>
    );
  }
  const index = p.match;
  const m = game.matches[index];
  if (!m || m.b === null) return null;
  const side = p.kind === 'playing' ? p.side : 'b';
  const played = game.matches.filter((x) => x.b !== null);
  const card = (s: 'a' | 'b') => {
    const t = game.songs[s === 'a' ? m.a : m.b!]!;
    const state = m.winner
      ? m.winner === s
        ? 'won'
        : 'lost'
      : p.kind === 'playing' && p.side === s
        ? 'playing'
        : '';
    return (
      <div className={`tv-card ${state}`}>
        <p className="tv-kicker">
          Song {s.toUpperCase()}
          {state === 'playing' && ' · now playing'}
          {state === 'won' && ' · advances'}
        </p>
        {t.artworkUrl ? (
          <img className="tv-art" src={t.artworkUrl} alt="" />
        ) : (
          <div className="tv-art placeholder" />
        )}
        <p className="tv-card-title">{t.title}</p>
        <p className="tv-artist">{t.artists.join(', ')}</p>
      </div>
    );
  };
  return (
    <section className="tv-stage">
      <p className="tv-kicker">
        {roundName(m.round, game.totalRounds)} · Match {played.indexOf(m) + 1} of{' '}
        {game.songs.length - 1}
      </p>
      <div className="tv-match">
        {card('a')}
        <span className="tv-vs">vs</span>
        {card('b')}
      </div>
      {p.kind === 'playing' ? (
        <ProgressBar now={now} startsAt={p.startsAt} endsAt={p.endsAt} />
      ) : (
        <ProgressBar now={1} startsAt={0} endsAt={1} />
      )}
      <SongPlayer
        key={`${index}-${side}`}
        track={game.songs[side === 'a' ? m.a : m.b]!}
        startsAt={p.kind === 'playing' ? p.startsAt : 0}
        endsAt={p.kind === 'playing' ? p.endsAt : 0}
        serverNow={serverNow}
        active={p.kind === 'playing'}
      />
      <p className="tv-message tv-result">{matchStatus(game, m, startIn, now)}</p>
      {!m.winner && (
        <PlayerGrid
          ids={game.participants}
          nameOf={nameOf}
          done={(id) => m.votedIds.includes(id)}
        />
      )}
    </section>
  );
}
