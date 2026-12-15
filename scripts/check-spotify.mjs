#!/usr/bin/env node
// Checks that the Spotify credentials in apps/worker/.dev.vars work without any user login.
// Prints only HTTP statuses and public data, never the credentials.
// Usage: node scripts/check-spotify.mjs [playlist-url-or-id]
import { readFileSync } from 'node:fs';

const vars = Object.fromEntries(
  readFileSync(new URL('../apps/worker/.dev.vars', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => /^\s*[A-Z_]+=/.test(l))
    .map((l) => {
      const i = l.indexOf('=');
      return [
        l.slice(0, i).trim(),
        l
          .slice(i + 1)
          .trim()
          .replace(/^"|"$/g, ''),
      ];
    }),
);
const { SPOTIFY_CLIENT_ID: id, SPOTIFY_CLIENT_SECRET: secret } = vars;
if (!id || !secret) {
  console.error('Fill in SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in apps/worker/.dev.vars');
  process.exit(1);
}

const tokenRes = await fetch('https://accounts.spotify.com/api/token', {
  method: 'POST',
  headers: {
    'content-type': 'application/x-www-form-urlencoded',
    authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`,
  },
  body: 'grant_type=client_credentials',
});
console.log(`token (client credentials): ${tokenRes.status}`);
if (!tokenRes.ok) process.exit(1);
const { access_token } = await tokenRes.json();
const api = (path) =>
  fetch(`https://api.spotify.com/v1${path}`, {
    headers: { authorization: `Bearer ${access_token}` },
  });

const arg = process.argv[2] ?? '';
const playlistId = arg.match(/playlist[/:]([A-Za-z0-9]+)/)?.[1] ?? arg;

const search = await api('/search?q=bohemian%20rhapsody&type=track&limit=3');
const s = await search.json();
console.log(`search: ${search.status}`, s.tracks?.items?.map((t) => t.name).join(' | ') ?? s.error);

if (playlistId) {
  const meta = await api(`/playlists/${playlistId}?fields=name,owner.display_name`);
  const m = await meta.json();
  console.log(`playlist metadata: ${meta.status}`, m.name ?? m.error);
  const items = await api(`/playlists/${playlistId}/items?limit=5`);
  const it = await items.json();
  const names = it.items?.map((x) => (x.item ?? x.track)?.name).filter(Boolean);
  console.log(`playlist items: ${items.status}`, names?.join(' | ') ?? JSON.stringify(it.error));
} else {
  console.log('(pass a public playlist link to also test playlist reading)');
}
