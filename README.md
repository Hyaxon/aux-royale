# Aux Royale

Pass the aux and let the group decide. Aux Royale is a multiplayer music game in the browser: start a lobby, share the code, and play with public Spotify playlists. Nobody needs an account. YouTube Music playlists are on the way, with fewer features.

<p>
  <img src="docs/screenshots/lobby.png" alt="Lobby: invite code, live player list and the host's game settings" width="280">
  &nbsp;
  <img src="docs/screenshots/results.png" alt="Rate the Playlist results: final standings, the songs ranked by average rating, hearts and the seed" width="280">
  &nbsp;
  <img src="docs/screenshots/who-results.png" alt="Who Picked It? results: final standings and everyone's picks, with which ones were played" width="280">
</p>

<sub>Current build. Regenerate with <code>npm run screenshots</code> while <code>npm run dev</code> is running.</sub>

## Game modes

> **Playable now:** both games with Spotify: Rate the Playlist (both playlist modes and both scoring styles) and Who Picked It?. **Still to come:** Consensus bonus awards and YouTube Music playlists.

### Rate the Playlist

Songs are drawn at random from one or more playlists and played in turn. Each player rates every song from 1 to 10 and can mark favourites.

- **Playlist source:** a single player's playlist (chosen by the host, assigned, or picked at random), or turn-based, with each player contributing a playlist.
- **Configurable draw:** the number of songs, plus an optional seed for reproducible draws.
- **Scoring:**
  - _Top Ratings_ (turn-based only): players score by the ratings their songs receive.
  - _Consensus_: players score by how closely their ratings match the group's, with bonus awards for notable voting patterns.

### Who Picked It?

Each player privately submits a set number of songs via Spotify search or link. A random subset of each player's songs is played, and players guess who submitted each one. Because the subset size varies per player, counting songs doesn't reveal the answer.

## Architecture

React, Vite and TypeScript on the frontend. Cloudflare Workers and Durable Objects on the backend, within the free tier. A shared, pure TypeScript game engine is used by both. See [docs/architecture.md](docs/architecture.md).

## Development

```
npm install
cp apps/worker/.dev.vars.example apps/worker/.dev.vars   # then add your Spotify app keys
node scripts/check-spotify.mjs "<public playlist link>"   # optional: verify the keys
npm run dev     # web on :5173, Worker on :8787
```

Spotify keys come from a free app at [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) (Web API). The app owner needs Spotify Premium.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow, branching strategy and review policy.
