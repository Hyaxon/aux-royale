# 🎵 Song Showdowns

An online party game for music battles. No sign-in needed: paste a Spotify or YouTube / YouTube Music playlist and play with friends.

## Game modes

### Rate the Playlist

One playlist, a random draw of songs. Each song plays and everyone rates it **1–10** and can ❤️ it.

- **Custom draw size:** choose how many songs to pull from the playlist.
- **Optional seed:** reproducible random draws.
- **Scoring variants:**
  - _Top Ratings_: the highest ratings win.
  - _Consensus_: points depend on how your vote compares to the rest of the lobby.

### Who Picked It?

The host sets how many songs each player submits. A **random number** of each player's songs gets drawn, so nobody can win by counting. Each song plays and everyone guesses who picked it.

## Tech

React + Vite + TypeScript frontend, Cloudflare Workers + Durable Objects backend (free tier), with a shared pure game engine. See [docs/architecture.md](docs/architecture.md).

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md) for the agile workflow, branching strategy and PR policy.
