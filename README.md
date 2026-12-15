# Aux Royale

Aux Royale is a browser-based multiplayer music game. Players join a lobby with a short code, with no account required, and play using public Spotify playlists. YouTube Music playlists have limited support.

## Game modes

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
npm run dev     # web on :5173, Worker on :8787
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow, branching strategy and review policy.
