# Aux Royale

Pass the aux and let the group decide. Aux Royale is a multiplayer music game in the browser: start a lobby, share the code, and play with public Spotify playlists and albums. Nobody needs an account. YouTube Music playlists work too in Rate the Playlist: their songs are found on Spotify and played from there.

**Play it at [aux.hyaxon.dev](https://aux.hyaxon.dev).**

<p>
  <img src="docs/screenshots/desktop/lobby.png" alt="Lobby: invite code, players, the chosen game and its settings" width="49%">
  <img src="docs/screenshots/desktop/rating.png" alt="Rate the Playlist: a song playing, the 1 to 10 rating buttons and the live scoreboard" width="49%">
</p>

<details>
<summary>More desktop screenshots</summary>

**Home**

<img src="docs/screenshots/desktop/home.png" alt="Home: your name, joining with a code, the games to host and saved playlists" width="100%">

**Rate the Playlist: results**

<img src="docs/screenshots/desktop/results.png" alt="Rate the Playlist results: final standings, awards, the songs by average rating, and the next game" width="100%">

**Who Picked It?: results**

<img src="docs/screenshots/desktop/who-results.png" alt="Who Picked It? results: final standings and everyone's picks" width="100%">

**Battle of the Bangers**

<img src="docs/screenshots/desktop/bracket.png" alt="Battle of the Bangers: two songs going head to head" width="100%">

**Know Your Friends**

<img src="docs/screenshots/desktop/friends.png" alt="Know Your Friends: the judge's order next to what everyone predicted" width="100%">

**TV mode**

<img src="docs/screenshots/desktop/tv.png" alt="TV mode: everyone’s ratings on a line, next to the scoreboard with points gained and places moved" width="100%">

</details>

<details>
<summary>Mobile screenshots</summary>

<p>
  <img src="docs/screenshots/mobile/home.png" alt="Home: your name, joining with a code, the games to host and saved playlists (phone)" width="32%">
  <img src="docs/screenshots/mobile/lobby.png" alt="Lobby: invite code, players, the chosen game and its settings (phone)" width="32%">
  <img src="docs/screenshots/mobile/rating.png" alt="Rate the Playlist: a song playing, the 1 to 10 rating buttons and the live scoreboard (phone)" width="32%">
  <img src="docs/screenshots/mobile/controller.png" alt="With a TV on: just the rating buttons" width="32%">
  <img src="docs/screenshots/mobile/results.png" alt="Rate the Playlist results: final standings, awards, the songs by average rating, and the next game (phone)" width="32%">
  <img src="docs/screenshots/mobile/who-results.png" alt="Who Picked It? results: final standings and everyone's picks (phone)" width="32%">
  <img src="docs/screenshots/mobile/bracket.png" alt="Battle of the Bangers: two songs going head to head (phone)" width="32%">
  <img src="docs/screenshots/mobile/friends-ranking.png" alt="Know Your Friends: five spots to put the songs in (phone)" width="32%">
  <img src="docs/screenshots/mobile/friends.png" alt="Know Your Friends: the judge's order next to what everyone predicted (phone)" width="32%">
</p>

</details>

<sub>Current build. Regenerate with <code>npm run screenshots</code> while <code>npm run dev</code> is running.</sub>

## Game modes

> **Playable now:** Rate the Playlist (both playlist modes, both scoring styles, bonus awards), Who Picked It?, Battle of the Bangers and Know Your Friends. Songs play as 30-second previews, with volume control. Got a TV or laptop in the room? **TV mode** shows the game and the scoreboard big and plays the music, and everyone’s phones become the controllers.

### Rate the Playlist

Songs are drawn at random from one or more playlists and played in turn. Each player rates every song from 1 to 10 and can mark favorites.

- **Playlist source:** a single player's playlist (chosen by the host, assigned, or picked at random), or turn-based, with each player contributing a playlist. Spotify playlists and albums, or YouTube Music playlists matched to Spotify.
- **Configurable draw:** the number of songs, plus an optional seed for reproducible draws.
- **Scoring:**
  - _Top Ratings_ (turn-based only): players score by the ratings their songs receive.
  - _Consensus_: players score by how closely their ratings match the group's, with bonus awards for notable voting patterns.

### Who Picked It?

Each player privately submits a set number of songs via Spotify search or link. A random subset of each player's songs is played, and players guess who submitted each one. Because the subset size varies per player, counting songs doesn't reveal the answer.

### Battle of the Bangers

Everyone's songs go into a single-elimination bracket. Each match plays two songs back to back, everyone votes for the one that advances (ties go to a coin flip), and the last song standing is crowned the lobby's champion. Songs come from each player's playlist (a few drawn at random) or are picked by hand. Who brought what stays secret until the end.

### Know Your Friends

Each round has a judge. Five songs play one by one, and the judge ranks them while everyone else predicts the judge's order. You can move songs around until the fifth one ends, then every order is revealed at once. A perfect prediction scores 10, minus one for every spot a song is off by. Everyone judges the same number of rounds, with songs from their own playlist or from one player's.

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

YouTube playlists are optional: add a `YOUTUBE_API_KEY` from a Google Cloud project with the YouTube Data API v3 enabled. Without one, YouTube links get a friendly "not set up" message.

## Running your own copy

Aux Royale runs on Cloudflare's free Workers plan. To host your own:

1. Point `apps/worker/wrangler.jsonc` at your own domain (the `routes` entry), or remove `routes` and set `"workers_dev": true` to use a free `workers.dev` address.
2. Build and deploy:

   ```
   npm run build
   cd apps/worker
   npx wrangler deploy
   ```

3. Add the Worker's secrets: `npx wrangler secret put SPOTIFY_CLIENT_ID`, then the same for `SPOTIFY_CLIENT_SECRET` and, optionally, `YOUTUBE_API_KEY`.

The included GitHub Actions workflow deploys on every push to `main`, and `develop` to a separate development site (the `dev` environment in `wrangler.jsonc`, with its own domain and secrets), when the repository has `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets, and skips itself otherwise.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow, branching strategy and review policy.
