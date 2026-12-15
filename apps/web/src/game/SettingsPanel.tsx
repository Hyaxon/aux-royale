import { useState } from 'react';
import {
  CLIP_SECONDS_OPTIONS,
  HIDDEN_SEED,
  SONG_COUNT_MAX,
  SONG_COUNT_MIN,
  type ClientMessage,
  type LobbyView,
  type RateSettings,
} from '@aux-royale/shared';

const clipLabel = (s: number) => (s === 0 ? 'Full' : `${s}s`);

interface Props {
  lobby: LobbyView;
  isHost: boolean;
  send: (msg: ClientMessage) => void;
}

export function SettingsPanel({ lobby, isHost, send }: Props) {
  const s = lobby.rateSettings;
  const update = (rate: Partial<RateSettings>) => send({ t: 'updateSettings', rate });
  const nameOf = (id: string | null) => lobby.players.find((p) => p.id === id)?.name ?? 'someone';

  if (!isHost) {
    const whose =
      s.pickerMode === 'host'
        ? 'the host’s playlist'
        : s.pickerMode === 'random'
          ? 'a random player’s playlist'
          : `${nameOf(s.pickerId)}’s playlist`;
    return (
      <section className="card">
        <h2>Rate the Playlist</h2>
        <p className="muted settings-summary">
          {s.songCount} songs from {whose}, {clipLabel(s.clipSeconds).toLowerCase()} clips,
          Consensus scoring{s.seed ? ', custom seed' : ''}.
        </p>
      </section>
    );
  }

  return (
    <section className="card settings">
      <h2>Game settings</h2>

      <Field label="Game">
        <Segmented
          value={lobby.gameType}
          options={[
            { value: 'rate-playlist', label: 'Rate the Playlist' },
            { value: 'who-picked', label: 'Who Picked It?', disabled: true, hint: 'Coming soon' },
          ]}
          onChange={(gameType) => send({ t: 'updateSettings', gameType })}
        />
      </Field>

      <Field label="Whose playlist">
        <Segmented
          value={s.pickerMode}
          options={[
            { value: 'host', label: 'Mine' },
            { value: 'player', label: 'Pick a player' },
            { value: 'random', label: 'Random' },
          ]}
          onChange={(pickerMode) => update({ pickerMode })}
        />
        {s.pickerMode === 'player' && (
          <select
            value={s.pickerId ?? ''}
            onChange={(e) => update({ pickerId: e.target.value || null })}
            aria-label="Player whose playlist to use"
          >
            <option value="">Choose a player…</option>
            {lobby.players.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
      </Field>

      <Field label="Songs">
        <SongCount value={s.songCount} onChange={(songCount) => update({ songCount })} />
      </Field>

      <Field label="Clip length">
        <Segmented
          value={s.clipSeconds}
          options={CLIP_SECONDS_OPTIONS.map((c) => ({ value: c, label: clipLabel(c) }))}
          onChange={(clipSeconds) => update({ clipSeconds })}
        />
        {s.clipSeconds === 0 || s.clipSeconds > 30 ? (
          <p className="hint">
            Spotify plays 30-second previews for anyone not logged into Spotify in their browser.
          </p>
        ) : null}
      </Field>

      <Field label="Scoring">
        <Segmented
          value={s.scoring}
          options={[
            { value: 'consensus', label: 'Consensus' },
            {
              value: 'top-ratings',
              label: 'Top Ratings',
              disabled: true,
              hint: 'Needs Turn-based mode (coming soon)',
            },
          ]}
          onChange={(scoring) => update({ scoring })}
        />
        <p className="hint">Points for rating close to the group’s average.</p>
      </Field>

      <Field label="Seed (optional)">
        <SeedInput
          value={s.seed === HIDDEN_SEED ? '' : s.seed}
          onCommit={(seed) => update({ seed })}
        />
        <p className="hint">Same seed and playlist, same songs. Leave empty for a random draw.</p>
      </Field>
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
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
  value,
  options,
  onChange,
}: {
  value: T;
  options: Option<T>[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="segmented" role="radiogroup">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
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

function SongCount({ value, onChange }: { value: number; onChange: (n: number) => void }) {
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
        aria-label="Fewer songs"
        disabled={value <= SONG_COUNT_MIN}
        onClick={() => onChange(value - 1)}
      >
        −
      </button>
      <input
        inputMode="numeric"
        aria-label="Number of songs"
        value={draft ?? String(value)}
        onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
      <button
        type="button"
        className="btn"
        aria-label="More songs"
        disabled={value >= SONG_COUNT_MAX}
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
