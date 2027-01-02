# Architecture

## Goals

- Anyone can host a lobby; **zero running cost** for the project owner (free tiers only).
- No sign-in required: Spotify and YouTube / YouTube Music playlists are read anonymously.
- Four game types: **Rate the Playlist**, **Who Picked It?**, **Battle of the Bangers** and **Know Your Friends**

## Overview

```
 Browser (React + Vite)                 Cloudflare (free tier)
 ┌──────────────────────────┐   HTTPS   ┌──────────────────────────────────────┐
 │ UI + Spotify/YouTube     │──────────▶│ Worker                                │
 │ embedded players         │           │  • serves static web build (assets)   │
 │                          │ WebSocket │  • /api/playlist  (Spotify, YouTube)  │
 │ @aux-royale/shared   │◀─────────▶│  • /api/lobby/:code/ws ──┐            │
 └──────────────────────────┘           │                          ▼            │
                                        │   Durable Object  "Lobby" (1 per code)│
                                        │    • authoritative game state         │
                                        │    • runs shared engine reducer       │
                                        │    • WebSocket hibernation, alarms    │
                                        └──────────────────────────────────────┘
```

### Packages (npm workspaces monorepo)

| Path              | What                                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared` | **Pure, transport-agnostic game engine**: state types, protocol messages, reducers, scoring, seeded PRNG. No I/O. Used by both client and server. |
| `apps/worker`     | Cloudflare Worker + `Lobby` Durable Object. Wires WebSockets to the engine; proxies music APIs so secrets stay server-side.                       |
| `apps/web`        | React SPA. Renders engine state, sends intents, controls the embedded players.                                                                    |

Because the engine is a pure reducer `(state, action) -> state`, the transport could later be swapped
(e.g. P2P/WebRTC) without touching game rules.

### Server authority & secrecy

The Durable Object is the only holder of full state. Each client gets a **per-player view**
(`project(state, playerId)`), so secrets such as who picked which song, other players' votes and
rankings before reveal, and the random seed (until the game ends) never reach other browsers.

## Music sources

Playback is always Spotify: songs play in the Spotify Embed iFrame API, which gives everyone a
30-second preview with no sign-in, in every browser. Clips are 15 or 30 seconds, so the preview
covers the whole round. (Full songs would need Spotify sign-in, which development-mode apps only
allow for 5 users; parked in the Later milestone.)

| Source                  | Read playlists                                                                    | Playback                                   |
| ----------------------- | --------------------------------------------------------------------------------- | ------------------------------------------ |
| Spotify                 | Web API, client-credentials flow (secret in Worker)                               | Spotify embed (30-second preview)          |
| YouTube / YouTube Music | YouTube Data API v3 with API key (10k units/day free; playlist pages cost 1 unit) | Matched to Spotify tracks, played as above |

Playlist responses are cached in the Worker (Cache API) to save quota.

Known constraints:

- Spotify restricts some endpoints for new apps (e.g. Spotify-owned editorial/algorithmic playlists may be unreadable). User-created public playlists work.
- YouTube Music playlist URLs (`music.youtube.com/playlist?list=...`) map onto YouTube playlist IDs. Videos are matched to Spotify tracks by title and artist (`music/match.ts`); songs with no confident match are skipped. Never played in a YouTube player (no ads).
- Matching needs one Spotify search per video, and the free Workers plan allows about 50 outgoing requests per invocation. So the Lobby matches in steps (`music/youtubeMatch.ts`): the first when the link is submitted, the rest on its alarm, about 40 searches each, until it has the songs the game draws. Players see "Matching songs… n/N". Videos are tried in a seeded random order, and matches are cached per playlist for a week, so replaying a saved playlist is quick.

## TV mode

A TV watches the lobby over its own socket, without a seat, and gets the view any player could see. Only the host can start it, and only from the lobby: the server gives the host's view a `tvKey` while no game is running, and turns away a `watch` without it. The key changes when the host does. A TV that was let in gets a pass (kept in its tab) to come back after a dropped connection, even mid-game.

## Link previews

Apps like Discord read a page's tags without running JavaScript, so the Worker serves every page and fills them in (`linkPreview.ts`). The general card's text is in `apps/web/index.html`; the Worker makes its addresses match the site being shared. A link to an open lobby gets an invite card with its own picture and its code, and nothing else about the lobby: apps cache cards, so the host or game could be out of date. `node scripts/link-preview.mjs` redraws both pictures.

## Adding a game

1. Write the rules as pure functions in `packages/shared/src/games/`, and wire them into `lobby.ts` and `protocol.ts`.
2. Add its id to `GAME_TYPES`. TypeScript then asks for the rest in `apps/web/src/game/`: its name, steps and settings summary (`modes.ts`), its icon (`ModeIcon.tsx`) and its settings (`SettingsPanel.tsx`). The home page, lobby picker and results screen pick it up from there.
3. Add its screen to `LobbyPage.tsx`, and its TV version to `TvPage.tsx`. The TV is the main screen, so it shows everything. While `lobby.tvOn`, players' screens show only their controls and never play music.

Keep settings short: only the choices that shape the game stay visible, and the rest go under "More options", which a host can fold away.

## Randomness

All random draws use a seeded PRNG in `shared`. If the host provides a seed, the draw is reproducible;
otherwise the server generates one. Seeds are revealed at game end.

## Free-tier budget (Cloudflare)

Workers free: 100k requests/day. Durable Objects (SQLite-backed) are on the free plan; incoming WebSocket
messages bill at 20:1 against requests, and hibernation means idle lobbies cost nothing. Lobbies are deleted
via DO alarms after inactivity.
