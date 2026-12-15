import { useState, type FormEvent } from 'react';
import { isSongList, NOT_A_LIST, parseMusicLink, type Playlist } from '@aux-royale/shared';
import {
  exportProfile,
  importProfile,
  removePlaylist,
  renamePlaylist,
  savePlaylist,
  useSavedPlaylists,
  type SavedPlaylist,
} from '../profile';

/** Home page card: saved playlists (kept on this device) and moving them to another device. */
export function MyPlaylists({ onImported }: { onImported?: () => void }) {
  const saved = useSavedPlaylists();
  return (
    <section className="card" aria-labelledby="my-playlists">
      <div>
        <h2 id="my-playlists">Your playlists</h2>
        <p className="muted small">
          Saved on this device only. No account needed. They show up first when it’s your turn to
          bring the music.
        </p>
      </div>
      {saved.length > 0 && (
        <ul className="saved-list">
          {saved.map((p) => (
            <SavedRow key={`${p.source}:${p.id}`} playlist={p} />
          ))}
        </ul>
      )}
      <AddPlaylist />
      <MoveProfile hasAnything={saved.length > 0} onImported={onImported} />
    </section>
  );
}

function SavedRow({ playlist }: { playlist: SavedPlaylist }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(playlist.name);

  const save = (e: FormEvent) => {
    e.preventDefault();
    renamePlaylist(playlist, name);
    setEditing(false);
  };

  return (
    <li className="saved-row">
      <SavedArt playlist={playlist} />
      {editing ? (
        <form className="row grow" onSubmit={save}>
          <input
            autoFocus
            value={name}
            maxLength={60}
            aria-label="Playlist name"
            onChange={(e) => setName(e.target.value)}
          />
          <button className="btn tiny" type="submit" disabled={!name.trim()}>
            Save
          </button>
        </form>
      ) : (
        <>
          <div className="track-text grow">
            <p className="track-title">{playlist.name}</p>
            <p className="muted small">
              {playlist.source === 'spotify' ? 'Spotify' : 'YouTube Music'}
            </p>
          </div>
          <button
            className="btn ghost tiny"
            aria-label={`Rename ${playlist.name}`}
            onClick={() => {
              setName(playlist.name);
              setEditing(true);
            }}
          >
            Rename
          </button>
          <button
            className="btn ghost tiny"
            aria-label={`Remove ${playlist.name}`}
            onClick={() => removePlaylist(playlist)}
          >
            Remove
          </button>
        </>
      )}
    </li>
  );
}

export function SavedArt({ playlist }: { playlist: Pick<SavedPlaylist, 'artworkUrl'> }) {
  return playlist.artworkUrl ? (
    <img src={playlist.artworkUrl} alt="" width={40} height={40} className="saved-art" />
  ) : (
    <div className="saved-art placeholder" />
  );
}

/** Save a playlist by link; we look it up once to get its real title and artwork. */
function AddPlaylist() {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseMusicLink(url);
    if (!parsed.ok) return setError(parsed.error);
    if (!isSongList(parsed.link)) return setError(NOT_A_LIST);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/playlist?url=${encodeURIComponent(url)}`);
      const body = (await res.json()) as {
        playlist?: Playlist;
        error?: { message?: string };
      };
      if (!body.playlist) throw new Error(body.error?.message ?? 'Couldn’t load that playlist.');
      const { source, id, kind, name, artworkUrl } = body.playlist;
      savePlaylist({
        source,
        id,
        ...(kind === 'album' && { kind: 'album' as const }),
        name,
        ...(artworkUrl && { artworkUrl }),
      });
      setUrl('');
    } catch (err) {
      setError((err as Error).message || 'Couldn’t load that playlist.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="stack-sm" onSubmit={add}>
      <div className="row">
        <input
          value={url}
          placeholder="Playlist or album link"
          aria-label="Playlist or album link to save"
          onChange={(e) => setUrl(e.target.value)}
        />
        <button className="btn" type="submit" disabled={!url.trim() || busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

function MoveProfile({
  hasAnything,
  onImported,
}: {
  hasAnything: boolean;
  onImported?: () => void;
}) {
  const [code, setCode] = useState('');
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const copy = async () => {
    const text = exportProfile();
    try {
      await navigator.clipboard.writeText(text);
      setNote({ kind: 'ok', text: 'Copied. Paste it on your other device.' });
    } catch {
      setCode(text);
      setNote({ kind: 'ok', text: 'Copy the code from the box below.' });
    }
  };
  const load = (e: FormEvent) => {
    e.preventDefault();
    const result = importProfile(code);
    if (!result.ok) return setNote({ kind: 'error', text: result.error });
    setCode('');
    onImported?.();
    setNote({
      kind: 'ok',
      text:
        result.added === 0
          ? 'Nothing new in that code. You already had everything.'
          : `Added ${result.added} playlist${result.added === 1 ? '' : 's'}.`,
    });
  };

  return (
    <details className="move-profile">
      <summary>Move to another device</summary>
      <p className="muted small">
        Copy a code here and paste it on the other device. It adds your playlists there.
      </p>
      {hasAnything && (
        <button className="btn tiny" type="button" onClick={copy}>
          Copy my code
        </button>
      )}
      <form className="row" onSubmit={load}>
        <input
          value={code}
          placeholder="Paste a code"
          aria-label="Profile code"
          onChange={(e) => setCode(e.target.value)}
        />
        <button className="btn" type="submit" disabled={!code.trim()}>
          Add
        </button>
      </form>
      {note && (
        <p className={note.kind === 'error' ? 'error' : 'muted small'} role="status">
          {note.text}
        </p>
      )}
    </details>
  );
}
