import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  exportProfile,
  importProfile,
  isSaved,
  loadName,
  MAX_SAVED_PLAYLISTS,
  playlistByline,
  playlistUrl,
  removePlaylist,
  renamePlaylist,
  savePlaylist,
  saveName,
  toSavable,
} from './profile';

const ROAD = { source: 'spotify' as const, id: '1Fh8wz098qGKlPmFZurvTw', name: 'Road Trip' };
const CHILL = { source: 'spotify' as const, id: '37i9dQZF1DX4WYpdgoIcn6', name: 'Chill' };
const YT = { source: 'youtube' as const, id: 'PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG', name: 'Mix' };

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.stubGlobal('window', new EventTarget());
});
const saved = () =>
  JSON.parse(store.get('aux:playlists') ?? '[]') as { id: string; name: string }[];

describe('saved playlists', () => {
  it('saves newest first, without duplicates, keeping a custom name', () => {
    savePlaylist(ROAD);
    savePlaylist(CHILL);
    renamePlaylist(ROAD, '  Summer   drive ');
    savePlaylist({ ...ROAD, name: 'Road Trip (from Spotify)' });
    expect(saved().map((p) => [p.id, p.name])).toEqual([
      [ROAD.id, 'Summer drive'],
      [CHILL.id, 'Chill'],
    ]);
    expect(isSaved(saved() as never, CHILL)).toBe(true);
    removePlaylist(CHILL);
    expect(saved()).toHaveLength(1);
  });

  it('remembers the author, refreshing it (and the cover) on replay but keeping a custom name', () => {
    savePlaylist(
      toSavable({ ...ROAD, kind: 'playlist', owner: 'Alice', artworkUrl: 'https://i/1' }),
    );
    renamePlaylist(ROAD, 'Summer drives');
    savePlaylist(toSavable({ ...ROAD, owner: 'Alice B', artworkUrl: 'https://i/2' }));
    expect(saved()).toEqual([
      { ...ROAD, name: 'Summer drives', owner: 'Alice B', artworkUrl: 'https://i/2' },
    ]);
    // A replay that doesn't know the author keeps the one we have.
    savePlaylist(toSavable(ROAD));
    expect(saved()[0]).toMatchObject({ owner: 'Alice B' });
    expect(playlistByline(saved()[0] as typeof ROAD & { owner: string })).toBe(
      'by Alice B · Spotify',
    );
    expect(playlistByline(YT)).toBe('YouTube Music');
  });

  it('carries the author through a profile code', () => {
    savePlaylist({ ...CHILL, owner: 'Bob' });
    savePlaylist(YT);
    const code = exportProfile();
    store.clear();
    importProfile(code);
    expect(saved()).toEqual([{ ...YT }, { ...CHILL, owner: 'Bob' }]);
  });

  it('ignores junk in storage and bad entries', () => {
    store.set('aux:playlists', '{not json');
    savePlaylist(ROAD);
    expect(saved()).toHaveLength(1);
    savePlaylist({ source: 'spotify', id: 'nope', name: 'x' });
    savePlaylist({ ...CHILL, artworkUrl: 'javascript:alert(1)' });
    expect(saved().map((p) => p.id)).toEqual([CHILL.id, ROAD.id]);
    expect(saved()[0]).not.toHaveProperty('artworkUrl');
  });

  it(`keeps at most ${MAX_SAVED_PLAYLISTS}`, () => {
    for (let i = 0; i < MAX_SAVED_PLAYLISTS + 5; i++) {
      savePlaylist({ ...ROAD, id: String(i).padStart(22, 'a') });
    }
    expect(saved()).toHaveLength(MAX_SAVED_PLAYLISTS);
  });

  it('builds the canonical link for each service', () => {
    expect(playlistUrl(ROAD)).toBe(`https://open.spotify.com/playlist/${ROAD.id}`);
    expect(playlistUrl(YT)).toBe(`https://music.youtube.com/playlist?list=${YT.id}`);
  });
});

describe('moving a profile', () => {
  it('round-trips through a code and merges without duplicates', () => {
    saveName('Riley');
    savePlaylist(ROAD);
    savePlaylist({ ...YT, artworkUrl: 'https://i.example.com/a.jpg' });
    renamePlaylist(YT, 'Café ☕ mix');
    const code = exportProfile();
    expect(code.startsWith('AUX1.')).toBe(true);

    store.clear(); // the other device
    savePlaylist(CHILL);
    savePlaylist(ROAD);
    expect(importProfile(code)).toEqual({ ok: true, added: 1 });
    expect(saved().map((p) => p.name)).toEqual(['Road Trip', 'Chill', 'Café ☕ mix']);
    expect(loadName()).toBe('Riley');
  });

  it('keeps an existing name on the new device', () => {
    saveName('Riley');
    const code = exportProfile();
    store.clear();
    saveName('Jordan');
    importProfile(code);
    expect(loadName()).toBe('Jordan');
  });

  it('explains bad codes', () => {
    expect(importProfile('hello')).toMatchObject({ ok: false });
    expect(importProfile('AUX1.%%%')).toMatchObject({ ok: false });
    expect(importProfile(exportProfile().slice(0, -3))).toMatchObject({ ok: false });
  });
});

describe('saved albums', () => {
  const ALBUM = {
    source: 'spotify' as const,
    kind: 'album' as const,
    id: '4aawyAB9vmqN3uQ7FjRGTy',
    name: 'Album',
  };

  it('keep their kind through saving, links and profile codes', () => {
    savePlaylist(ALBUM);
    savePlaylist(ROAD);
    expect(saved()[1]).toMatchObject({ kind: 'album' });
    expect(playlistUrl(ALBUM)).toBe(`https://open.spotify.com/album/${ALBUM.id}`);
    const code = exportProfile();
    store.clear();
    expect(importProfile(code)).toEqual({ ok: true, added: 2 });
    expect(saved().map((p) => ('kind' in p ? p.kind : undefined))).toEqual([undefined, 'album']);
  });
});
