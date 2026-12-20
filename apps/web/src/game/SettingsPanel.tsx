import { useState, type ReactNode } from 'react';
import { radioGroupKeys, rovingTabIndex } from '../a11y';
import {
  BRACKET_SONGS_MAX,
  BRACKET_SONGS_MIN,
  CLIP_SECONDS_OPTIONS,
  HIDDEN_SEED,
  JUDGE_TURNS_MAX,
  JUDGE_TURNS_MIN,
  SONG_COUNT_MAX,
  SONG_COUNT_MIN,
  PICKS_MAX,
  PICKS_MIN,
  TURNS_MAX,
  TURNS_MIN,
  type BracketSettings,
  type ClientMessage,
  type FrequencySettings,
  type GameType,
  type LobbyView,
  type RateSettings,
  type WhoSettings,
} from '@aux-royale/shared';
import { Fold } from './Fold';
import { GameDetails } from './GameDetails';
import { GamePicker } from './GamePicker';
import { ModeIcon } from './ModeIcon';
import { MODES } from './modes';

const clipLabel = (s: number) => `${s}s`;

interface Props {
  lobby: LobbyView;
  isHost: boolean;
  send: (msg: ClientMessage) => void;
}

const PANELS: Record<GameType, (props: Props) => ReactNode> = {
  'rate-playlist': RateSettingsPanel,
  'who-picked': WhoSettingsPanel,
  bracket: BracketSettingsPanel,
  'same-frequency': FrequencySettingsPanel,
};

/**
 * The host picks and sets up the game here; everyone else sees what's coming up. The picker stays
 * mounted across game types, so keyboard focus stays on it when switching games.
 */
export function SettingsPanel(props: Props) {
  const { lobby, isHost, send } = props;
  const mode = MODES[lobby.gameType];
  const Panel = PANELS[lobby.gameType];
  const tip = mode.tip(lobby);
  if (!isHost) {
    return (
      <section className="card game-intro">
        <div className="game-intro-head">
          <ModeIcon type={lobby.gameType} />
          <div>
            <h2>{mode.name}</h2>
            <p className="muted">{mode.tagline}</p>
          </div>
        </div>
        <ol className="steps">
          {mode.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <h3 className="setting-label">Settings</h3>
        <GameDetails lobby={lobby} />
        {tip && <p className="hint">{tip}</p>}
      </section>
    );
  }
  return (
    <section className="card settings">
      <h2>Game</h2>
      <GamePicker lobby={lobby} send={send} />
      <Panel {...props} />
    </section>
  );
}

/** Settings most games leave alone. Closed, the row still shows their current values. */
function MoreOptions({ summary, children }: { summary: string[]; children: ReactNode }) {
  return (
    <Fold id="options" title="More options" summary={summary.join(' · ')}>
      {children}
    </Fold>
  );
}

function RateSettingsPanel({ lobby, send }: Props) {
  const s = lobby.rateSettings;
  const update = (rate: Partial<RateSettings>) => send({ t: 'updateSettings', rate });

  const turns = s.playlistMode === 'turns';
  const scoringName = s.scoring === 'top-ratings' ? 'Top Ratings' : 'Consensus';

  return (
    <>
      <Field label="Playlists">
        <Segmented
          label="Playlists"
          value={s.playlistMode}
          options={[
            { value: 'single', label: 'One playlist' },
            { value: 'turns', label: 'Everyone brings one' },
          ]}
          onChange={(playlistMode) => update({ playlistMode })}
        />
        <p className="hint">
          {turns
            ? 'Players take turns: each turn plays a random song from that player’s playlist.'
            : 'Songs are drawn at random from one player’s playlist.'}
        </p>
      </Field>

      {turns ? (
        <Field label="Turns per player">
          <NumberStepper
            value={s.turnsPerPlayer}
            min={TURNS_MIN}
            max={TURNS_MAX}
            label="turns per player"
            onChange={(turnsPerPlayer) => update({ turnsPerPlayer })}
          />
        </Field>
      ) : (
        <>
          <Field label="Whose playlist">
            <Segmented
              label="Whose playlist"
              value={s.pickerMode}
              options={[
                { value: 'host', label: 'Mine' },
                { value: 'player', label: 'Pick a player' },
                { value: 'random', label: 'Random' },
              ]}
              onChange={(pickerMode) => update({ pickerMode })}
            />
            {s.pickerMode === 'player' && (
              <PlayerSelect
                lobby={lobby}
                value={s.pickerId}
                onChange={(pickerId) => update({ pickerId })}
              />
            )}
          </Field>

          <Field label="Songs">
            <NumberStepper
              value={s.songCount}
              min={SONG_COUNT_MIN}
              max={SONG_COUNT_MAX}
              label="songs"
              onChange={(songCount) => update({ songCount })}
            />
          </Field>
        </>
      )}

      <MoreOptions
        summary={[
          `${clipLabel(s.clipSeconds)} clips`,
          scoringName,
          ...(s.scoring === 'consensus' ? [s.awards ? 'Awards on' : 'Awards off'] : []),
          ...(s.seed ? ['Custom seed'] : []),
        ]}
      >
        <Field label="Clip length">
          <Segmented
            label="Clip length"
            value={s.clipSeconds}
            options={CLIP_SECONDS_OPTIONS.map((c) => ({ value: c, label: clipLabel(c) }))}
            onChange={(clipSeconds) => update({ clipSeconds })}
          />
        </Field>

        <Field label="Scoring">
          <Segmented
            label="Scoring"
            value={s.scoring}
            options={[
              { value: 'consensus', label: 'Consensus' },
              {
                value: 'top-ratings',
                label: 'Top Ratings',
                disabled: !turns,
                hint: turns ? undefined : 'Needs “Everyone brings one”',
              },
            ]}
            onChange={(scoring) => update({ scoring })}
          />
          <p className="hint">
            {s.scoring === 'top-ratings'
              ? 'Your score is the average rating your picks get from everyone else. You rate your own picks too, just for fun: they don’t score.'
              : 'Points for rating close to the group’s average. Everyone scores on every song, your own picks included.'}
          </p>
        </Field>

        {s.scoring === 'consensus' && (
          <Field label="Bonus awards">
            <Segmented
              label="Bonus awards"
              value={s.awards ? 'on' : 'off'}
              options={[
                { value: 'on', label: 'On' },
                { value: 'off', label: 'Off' },
              ]}
              onChange={(v) => update({ awards: v === 'on' })}
            />
            <p className="hint">
              Extra points for a Hot Take, a Bullseye, a Cluster, and streaks like In Sync and On
              the Pulse.
            </p>
          </Field>
        )}

        <Field label="Seed (optional)">
          <SeedInput
            value={s.seed === HIDDEN_SEED ? '' : s.seed}
            onCommit={(seed) => update({ seed })}
          />
          <p className="hint">
            Same seed and playlists, same songs. Leave it empty for a random draw.
          </p>
        </Field>
      </MoreOptions>
    </>
  );
}

function WhoSettingsPanel({ lobby, send }: Props) {
  const s = lobby.whoSettings;
  const update = (who: Partial<WhoSettings>) => send({ t: 'updateSettings', who });
  const range =
    s.minPlayed === s.picksPerPlayer
      ? `all ${s.picksPerPlayer}`
      : `${s.minPlayed} to ${s.picksPerPlayer}`;

  return (
    <>
      <Field label="Songs per player">
        <NumberStepper
          value={s.picksPerPlayer}
          min={PICKS_MIN}
          max={PICKS_MAX}
          label="songs per player"
          onChange={(picksPerPlayer) => update({ picksPerPlayer })}
        />
      </Field>

      <Field label="Reveal pickers">
        <Segmented
          label="Reveal pickers"
          value={s.revealAt}
          options={[
            { value: 'song', label: 'After each song' },
            { value: 'end', label: 'At the end' },
          ]}
          onChange={(revealAt) => update({ revealAt })}
        />
        <p className="hint">
          {s.revealAt === 'end'
            ? 'Songs play back to back. Who picked what, and the scores, stay secret until the very end.'
            : 'After each song, see who picked it and who guessed right.'}
        </p>
      </Field>

      <MoreOptions
        summary={[
          `${clipLabel(s.clipSeconds)} clips`,
          `${range} played each`,
          s.revealUnplayed ? 'Unplayed shown' : 'Unplayed secret',
          ...(s.seed ? ['Custom seed'] : []),
        ]}
      >
        <Field label="Fewest played per player">
          <NumberStepper
            value={s.minPlayed}
            min={0}
            max={s.picksPerPlayer}
            label="songs played at least"
            onChange={(minPlayed) => update({ minPlayed })}
          />
          <p className="hint">
            Between {range} of each player’s songs get played, at random, so counting songs won’t
            give anyone away.
          </p>
        </Field>

        <Field label="Clip length">
          <Segmented
            label="Clip length"
            value={s.clipSeconds}
            options={CLIP_SECONDS_OPTIONS.map((c) => ({ value: c, label: clipLabel(c) }))}
            onChange={(clipSeconds) => update({ clipSeconds })}
          />
        </Field>

        <Field label="Unplayed picks at the end">
          <Segmented
            label="Unplayed picks at the end"
            value={s.revealUnplayed ? 'show' : 'hide'}
            options={[
              { value: 'show', label: 'Show' },
              { value: 'hide', label: 'Keep secret' },
            ]}
            onChange={(v) => update({ revealUnplayed: v === 'show' })}
          />
          <p className="hint">
            {s.revealUnplayed
              ? 'The results list every song people picked, played or not.'
              : 'The results only list songs that were played. You still see your own unplayed picks, to use another time.'}
          </p>
        </Field>

        <Field label="Seed (optional)">
          <SeedInput
            value={s.seed === HIDDEN_SEED ? '' : s.seed}
            onCommit={(seed) => update({ seed })}
          />
        </Field>
      </MoreOptions>
    </>
  );
}

function BracketSettingsPanel({ lobby, send }: Props) {
  const s = lobby.bracketSettings;
  const update = (bracket: Partial<BracketSettings>) => send({ t: 'updateSettings', bracket });
  const songs = `${s.songsPerPlayer} song${s.songsPerPlayer === 1 ? '' : 's'}`;

  return (
    <>
      <Field label="Songs come from">
        <Segmented
          label="Songs come from"
          value={s.source}
          options={[
            { value: 'picks', label: 'Pick songs' },
            { value: 'playlist', label: 'A playlist' },
          ]}
          onChange={(source) => update({ source })}
        />
        <p className="hint">
          {s.source === 'playlist'
            ? `Everyone pastes a playlist and ${songs} are drawn from it at random.`
            : `Everyone searches for ${songs} of their own choosing.`}
        </p>
      </Field>

      <Field label="Songs per player">
        <NumberStepper
          value={s.songsPerPlayer}
          min={BRACKET_SONGS_MIN}
          max={BRACKET_SONGS_MAX}
          label="songs per player"
          onChange={(songsPerPlayer) => update({ songsPerPlayer })}
        />
      </Field>

      <MoreOptions
        summary={[`${clipLabel(s.clipSeconds)} clips`, s.seed ? 'Custom seed' : 'Random draw']}
      >
        <Field label="Clip length">
          <Segmented
            label="Clip length"
            value={s.clipSeconds}
            options={CLIP_SECONDS_OPTIONS.map((c) => ({ value: c, label: clipLabel(c) }))}
            onChange={(clipSeconds) => update({ clipSeconds })}
          />
          <p className="hint">Each match plays two clips back to back.</p>
        </Field>

        <Field label="Seed (optional)">
          <SeedInput
            value={s.seed === HIDDEN_SEED ? '' : s.seed}
            onCommit={(seed) => update({ seed })}
          />
        </Field>
      </MoreOptions>
    </>
  );
}

function FrequencySettingsPanel({ lobby, send }: Props) {
  const s = lobby.frequencySettings;
  const update = (frequency: Partial<FrequencySettings>) =>
    send({ t: 'updateSettings', frequency });

  return (
    <>
      <Field label="Songs come from">
        <Segmented
          label="Songs come from"
          value={s.source}
          options={[
            { value: 'judge', label: 'The judge' },
            { value: 'player', label: 'Pick a player' },
            { value: 'random', label: 'Random player' },
          ]}
          onChange={(source) => update({ source })}
        />
        {s.source === 'player' && (
          <PlayerSelect
            lobby={lobby}
            value={s.pickerId}
            onChange={(pickerId) => update({ pickerId })}
          />
        )}
        <p className="hint">
          {s.source === 'judge'
            ? 'Everyone brings a playlist. Yours plays when you’re the judge.'
            : 'One playlist supplies the songs for every round.'}
        </p>
      </Field>

      <Field label="Turns each as judge">
        <NumberStepper
          value={s.turnsPerPlayer}
          min={JUDGE_TURNS_MIN}
          max={JUDGE_TURNS_MAX}
          label="turns each as judge"
          onChange={(turnsPerPlayer) => update({ turnsPerPlayer })}
        />
      </Field>

      <MoreOptions
        summary={[`${clipLabel(s.clipSeconds)} clips`, s.seed ? 'Custom seed' : 'Random draw']}
      >
        <Field label="Clip length">
          <Segmented
            label="Clip length"
            value={s.clipSeconds}
            options={CLIP_SECONDS_OPTIONS.map((c) => ({ value: c, label: clipLabel(c) }))}
            onChange={(clipSeconds) => update({ clipSeconds })}
          />
          <p className="hint">Each round plays five clips back to back.</p>
        </Field>

        <Field label="Seed (optional)">
          <SeedInput
            value={s.seed === HIDDEN_SEED ? '' : s.seed}
            onCommit={(seed) => update({ seed })}
          />
        </Field>
      </MoreOptions>
    </>
  );
}

function PlayerSelect({
  lobby,
  value,
  onChange,
}: {
  lobby: LobbyView;
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  return (
    <select
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value || null)}
      aria-label="Player whose playlist to use"
    >
      <option value="">Choose a player…</option>
      {lobby.players.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="setting">
      <span className="setting-label">{label}</span>
      <div className="setting-body">{children}</div>
    </div>
  );
}

interface Option<T> {
  value: T;
  label: string;
  disabled?: boolean;
  hint?: string;
}

function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  /** Accessible name for the group (usually the field label). */
  label: string;
  value: T;
  options: Option<T>[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label} onKeyDown={radioGroupKeys}>
      {options.map((o, i) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={rovingTabIndex(
            o.value === value,
            options.some((x) => x.value === value && !x.disabled),
            i === options.findIndex((x) => !x.disabled),
          )}
          className={o.value === value ? 'on' : ''}
          disabled={o.disabled}
          title={o.hint}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function NumberStepper({
  value,
  min,
  max,
  label,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  /** Plural noun, e.g. "songs". */
  label: string;
  onChange: (n: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const n = Number(draft);
    if (Number.isFinite(n)) onChange(n);
    setDraft(null);
  };
  return (
    <div className="stepper">
      <button
        type="button"
        className="btn"
        aria-label={`Fewer ${label}`}
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
      >
        −
      </button>
      <input
        inputMode="numeric"
        aria-label={`Number of ${label}`}
        value={draft ?? String(value)}
        onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
      <button
        type="button"
        className="btn"
        aria-label={`More ${label}`}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
      >
        +
      </button>
    </div>
  );
}

function SeedInput({ value, onCommit }: { value: string; onCommit: (seed: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <input
      value={draft ?? value}
      maxLength={32}
      placeholder="Random"
      aria-label="Seed"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
    />
  );
}
