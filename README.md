# Aux Royale

Pass the aux and let the group decide. Aux Royale is a multiplayer music game in the browser: start a lobby, share the code, and play with public Spotify playlists and albums. Nobody needs an account. YouTube Music playlists work too in Rate the Playlist: their songs are found on Spotify and played from there.

<p>
  <img src="docs/screenshots/lobby.png" alt="Lobby: invite code, live player list and the host's game settings" width="280">
  &nbsp;
  <img src="docs/screenshots/results.png" alt="Rate the Playlist results: final standings, the songs ranked by average rating, hearts and the seed" width="280">
  &nbsp;
  <img src="docs/screenshots/who-results.png" alt="Who Picked It? results: final standings and everyone's picks, with which ones were played" width="280">
</p>

<sub>Current build. Regenerate with <code>npm run screenshots</code> while <code>npm run dev</code> is running.</sub>

## Game modes

> **Playable now:** Rate the Playlist (both playlist modes, both scoring styles, bonus awards) and Who Picked It?. Songs play as 30-second Spotify previews.

### Rate the Playlist

Songs are drawn at random from one or more playlists and played in turn. Each player rates every song from 1 to 10 and can mark favorites.

- **Playlist source:** a single player's playlist (chosen by the host, assigned, or picked at random), or turn-based, with each player contributing a playlist. Spotify playlists and albums, or YouTube Music playlists matched to Spotify.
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

YouTube playlists are optional: add a `YOUTUBE_API_KEY` from a Google Cloud project with the YouTube Data API v3 enabled. Without one, YouTube links get a friendly "not set up" message.

## Deploying

Every push to `main` deploys to Cloudflare at **https://aux.hyaxon.dev** (`.github/workflows/deploy.yml`). The domain's DNS is on Cloudflare, so the deploy creates the DNS record and HTTPS certificate itself; the `workers.dev` address is off. Until the Cloudflare secrets exist, the job skips itself with a note. One-time setup:

1. Use the Cloudflare account that holds the `hyaxon.dev` domain (free plan is enough).
2. Create an API token from the **Edit Cloudflare Workers** template (My Profile → API Tokens), with Zone Resources including `hyaxon.dev`. If the first deploy fails setting up the custom domain, add **Zone → DNS → Edit** to the token.
3. Add two repository secrets on GitHub (Settings → Secrets and variables → Actions): `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` (shown on the Workers overview page).
4. Give the Worker its own secrets, once, from your machine:

   ```
   cd apps/worker
   npx wrangler login
   npx wrangler secret put SPOTIFY_CLIENT_ID
   npx wrangler secret put SPOTIFY_CLIENT_SECRET
   npx wrangler secret put YOUTUBE_API_KEY   # optional
   ```

   The first `wrangler secret put` creates the Worker if it doesn't exist yet. You can also deploy by hand: `npm run build`, then `npx wrangler deploy` in `apps/worker`.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow, branching strategy and review policy.
