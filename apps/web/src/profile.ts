import { useSyncExternalStore } from 'react';
import {
  isAvatar,
  isSongList,
  isPlayerColor,
  randomAvatar,
  type Avatar,
  musicLinkUrl,
  NAME_MAX_LENGTH,
  nameProblem,
  normalizeName,
  parseMusicLink,
  type MusicSource,
  type PlayerColor,
} from '@aux-royale/shared';

/*
 * The player profile lives only on this device (localStorage): a nickname and saved playlists.
 * No account, nothing stored on the server. An export code moves it to another device.
 */

const NAME_KEY = 'aux:name';
export const COLOR_KEY = 'aux:color';
const PLAYLISTS_KEY = 'aux:playlists';
/** Fired on this tab when the profile changes (`storage` only fires in other tabs). */
const CHANGE_EVENT = 'aux:profile';
export const MAX_SAVED_PLAYLISTS = 50;
const LABEL_MAX_LENGTH = 60;

export interface SavedPlaylist {
  source: MusicSource;
  id: string;
  /** Spotify albums save like playlists; missing means a playlist. */
  kind?: 'album';
  /** Title from the service when saved; the player can rename it. */
  name: string;
  /** Who made it (playlist owner, album artists or YouTube channel). */
  owner?: string;
  artworkUrl?: string;
}

export const loadName = (): string => localStorage.getItem(NAME_KEY) ?? '';
/** Save a valid, allowed name and return it; null when `nameProblem` would object. */
export function saveName(raw: string): string | null {
  const name = nameProblem(raw) ? null : normalizeName(raw);
  if (name) {
    localStorage.setItem(NAME_KEY, name);
    changed();
  }
  return name;
}

/** Foldable lobby sections start open. Only closing one is remembered. */
const foldKey = (id: string) => `aux:closed:${id}`;
export const isFoldOpen = (id: string): boolean => localStorage.getItem(foldKey(id)) === null;
export function saveFoldOpen(id: string, open: boolean) {
  if (open) localStorage.removeItem(foldKey(id));
  else localStorage.setItem(foldKey(id), '1');
}

const AVATAR_KEY = 'aux:avatar';

/** This device's avatar, sent when joining. A random one is made (and kept) on first visit. */
export function loadAvatar(): Avatar {
  try {
    const a: unknown = JSON.parse(localStorage.getItem(AVATAR_KEY) ?? 'null');
    if (isAvatar(a)) return a;
  } catch {
    // fall through to a fresh one
  }
  // Store it quietly: this runs while the lobby renders, and announcing a profile change here
  // would make other components (the saved playlists list) update mid-render.
  const fresh = randomAvatar(Math.random);
  localStorage.setItem(AVATAR_KEY, JSON.stringify(fresh));
  return fresh;
}
export function saveAvatar(avatar: Avatar) {
  localStorage.setItem(AVATAR_KEY, JSON.stringify(avatar));
  changed();
}

/** Preferred player color, sent when joining a lobby. */
export function loadColor(): PlayerColor | undefined {
  const c = localStorage.getItem(COLOR_KEY);
  return isPlayerColor(c) ? c : undefined;
}
export function saveColor(color: PlayerColor) {
  localStorage.setItem(COLOR_KEY, color);
  changed();
}

export const playlistUrl = (p: Pick<SavedPlaylist, 'source' | 'id' | 'kind'>) =>
  musicLinkUrl(
    p.source === 'spotify'
      ? { source: 'spotify', kind: p.kind === 'album' ? 'album' : 'playlist', id: p.id }
      : { source: 'youtube', kind: 'playlist', id: p.id },
  );

const cleanLabel = (raw: unknown) =>
  typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX_LENGTH) : '';

/** Validate one saved playlist from storage or an import; anything odd is dropped. */
function toSaved(raw: unknown): SavedPlaylist | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if ((r.source !== 'spotify' && r.source !== 'youtube') || typeof r.id !== 'string') return null;
  const album = r.source === 'spotify' && r.kind === 'album';
  const parsed = parseMusicLink(
    playlistUrl({ source: r.source, id: r.id, ...(album && { kind: 'album' as const }) }),
  );
  if (!parsed.ok || !isSongList(parsed.link)) return null;
  const name = cleanLabel(r.name) || 'Untitled playlist';
  const owner = cleanLabel(r.owner);
  const art =
    typeof r.artworkUrl === 'string' && /^https:\/\/[^\s"'<>]+$/.test(r.artworkUrl)
      ? r.artworkUrl
      : undefined;
  return {
    source: parsed.link.source,
    id: parsed.link.id,
    ...(album && { kind: 'album' as const }),
    name,
    ...(owner && { owner }),
    ...(art && { artworkUrl: art }),
  };
}

function readPlaylists(): SavedPlaylist[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PLAYLISTS_KEY) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.map(toSaved).filter((p): p is SavedPlaylist => p !== null);
  } catch {
    return [];
  }
}

function writePlaylists(list: SavedPlaylist[]) {
  localStorage.setItem(PLAYLISTS_KEY, JSON.stringify(list.slice(0, MAX_SAVED_PLAYLISTS)));
  changed();
}

function changed() {
  cachedRaw = null;
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

// useSyncExternalStore needs a stable snapshot: re-parse only when the stored text changes.
let cachedRaw: string | null = null;
let cachedList: SavedPlaylist[] = [];
function snapshot(): SavedPlaylist[] {
  const raw = localStorage.getItem(PLAYLISTS_KEY) ?? '[]';
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedList = readPlaylists();
  }
  return cachedList;
}
function subscribe(cb: () => void) {
  window.addEventListener(CHANGE_EVENT, cb);
  window.addEventListener('storage', cb);
  return () => {
    window.removeEventListener(CHANGE_EVENT, cb);
    window.removeEventListener('storage', cb);
  };
}

/** Saved playlists, most recently saved first; re-renders when they change (in any tab). */
export function useSavedPlaylists(): SavedPlaylist[] {
  return useSyncExternalStore(subscribe, snapshot);
}

const same = (a: Pick<SavedPlaylist, 'source' | 'id'>, b: Pick<SavedPlaylist, 'source' | 'id'>) =>
  a.source === b.source && a.id === b.id;

export const isSaved = (list: SavedPlaylist[], p: Pick<SavedPlaylist, 'source' | 'id'>) =>
  list.some((s) => same(s, p));

/** The fields worth keeping from a loaded playlist (or a game's summary of one). */
export function toSavable(p: {
  source: MusicSource;
  id: string;
  kind?: 'playlist' | 'album';
  name: string;
  owner?: string;
  artworkUrl?: string;
}): SavedPlaylist {
  return {
    source: p.source,
    id: p.id,
    ...(p.kind === 'album' && { kind: 'album' as const }),
    name: p.name,
    ...(p.owner && { owner: p.owner }),
    ...(p.artworkUrl && { artworkUrl: p.artworkUrl }),
  };
}

/** Save (or move to the top, keeping a custom name). Author and cover refresh from `p`. */
export function savePlaylist(p: SavedPlaylist) {
  const list = readPlaylists();
  const existing = list.find((s) => same(s, p));
  const entry = toSaved(
    existing ? { ...existing, ...p, name: existing.name, owner: p.owner ?? existing.owner } : p,
  );
  if (!entry) return;
  writePlaylists([entry, ...list.filter((s) => !same(s, p))]);
}

export function renamePlaylist(p: Pick<SavedPlaylist, 'source' | 'id'>, name: string) {
  const label = cleanLabel(name);
  if (!label) return;
  writePlaylists(readPlaylists().map((s) => (same(s, p) ? { ...s, name: label } : s)));
}

export function removePlaylist(p: Pick<SavedPlaylist, 'source' | 'id'>) {
  writePlaylists(readPlaylists().filter((s) => !same(s, p)));
}

/* ------------------------------------------------------------------------------------------------
 * Moving to another device: the whole profile as one copy-paste code.
 * --------------------------------------------------------------------------------------------- */

const CODE_PREFIX = 'AUX1.';

const toBase64Url = (text: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(text)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const fromBase64Url = (code: string) =>
  new TextDecoder().decode(
    Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
  );

/** Artwork is left out to keep the code short; it comes back the next time you play the list. */
export function exportProfile(): string {
  // s = Spotify playlist, a = Spotify album, y = YouTube playlist.
  const tag = (p: SavedPlaylist) => (p.source === 'youtube' ? 'y' : p.kind === 'album' ? 'a' : 's');
  const playlists = readPlaylists().map((p) =>
    p.owner ? [tag(p), p.id, p.name, p.owner] : [tag(p), p.id, p.name],
  );
  return CODE_PREFIX + toBase64Url(JSON.stringify({ n: loadName(), p: playlists }));
}

export type ImportResult = { ok: true; added: number } | { ok: false; error: string };

/** Merge an exported profile into this device: adds missing playlists, takes the name if unset. */
export function importProfile(code: string): ImportResult {
  const trimmed = code.trim();
  if (!trimmed.startsWith(CODE_PREFIX)) {
    return { ok: false, error: 'That doesn’t look like an Aux Royale profile code.' };
  }
  let data: { n?: unknown; p?: unknown };
  try {
    data = JSON.parse(fromBase64Url(trimmed.slice(CODE_PREFIX.length))) as typeof data;
  } catch {
    return { ok: false, error: 'That code is incomplete. Copy the whole thing and try again.' };
  }
  const incoming = (Array.isArray(data.p) ? data.p : [])
    .map((row: unknown) =>
      Array.isArray(row)
        ? toSaved({
            source: row[0] === 'y' ? 'youtube' : 'spotify',
            ...(row[0] === 'a' && { kind: 'album' }),
            id: row[1],
            name: row[2],
            owner: row[3],
          })
        : null,
    )
    .filter((p): p is SavedPlaylist => p !== null);

  const current = readPlaylists();
  const added = incoming.filter((p) => !isSaved(current, p));
  writePlaylists([...current, ...added]);
  if (!loadName() && typeof data.n === 'string' && data.n.length <= NAME_MAX_LENGTH * 4) {
    saveName(data.n);
  }
  return { ok: true, added: added.length };
}

/** "by Alice · Spotify", or just the service when the author isn't known. */
export function playlistByline(p: Pick<SavedPlaylist, 'owner' | 'source'>): string {
  const service = p.source === 'spotify' ? 'Spotify' : 'YouTube Music';
  return p.owner ? `by ${p.owner} · ${service}` : service;
}
