# Architecture

## Goals

- Anyone can host a lobby; **zero running cost** for the project owner (free tiers only).
- No sign-in required: Spotify and YouTube / YouTube Music playlists are read anonymously.
- Two game types: **Rate the Playlist** and **Who Picked It?**

## Overview

```
 Browser (React + Vite)                 Cloudflare (free tier)
 ┌──────────────────────────┐   HTTPS   ┌──────────────────────────────────────┐
 │ UI + Spotify/YouTube     │──────────▶│ Worker                                │
 │ embedded players         │           │  • serves static web build (assets)   │
 │                          │ WebSocket │  • /api/playlist  (Spotify, YouTube)  │
 │ @song-showdowns/shared   │◀─────────▶│  • /api/lobby/:code/ws ──┐            │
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
(`project(state, playerId)`), so secrets such as who picked which song, other players' votes before
reveal, and the random seed (until the game ends) never reach other browsers.

## Music sources

| Source                  | Read playlists                                                                    | Playback without sign-in                                                                                                  |
| ----------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Spotify                 | Web API, client-credentials flow (secret in Worker)                               | Spotify Embed iFrame API: 30 s preview when logged out, full track if the listener is logged into Spotify in that browser |
| YouTube / YouTube Music | YouTube Data API v3 with API key (10k units/day free; playlist pages cost 1 unit) | YouTube IFrame Player API: full track                                                                                     |

The host sets a **clip length** (e.g. 30 s / 60 s / full). Spotify tracks are capped at the preview length for logged-out listeners.
Playlist responses are cached in the Worker (Cache API) to save quota.

Known constraints:

- Spotify restricts some endpoints for new apps (e.g. Spotify-owned editorial/algorithmic playlists may be unreadable). User-created public playlists work.
- YouTube Music playlist URLs (`music.youtube.com/playlist?list=...`) map onto YouTube playlist IDs.

## Randomness

All random draws use a seeded PRNG in `shared`. If the host provides a seed, the draw is reproducible;
otherwise the server generates one. Seeds are revealed at game end.

## Free-tier budget (Cloudflare)

Workers free: 100k requests/day. Durable Objects (SQLite-backed) are on the free plan; incoming WebSocket
messages bill at 20:1 against requests, and hibernation means idle lobbies cost nothing. Lobbies are deleted
via DO alarms after inactivity.
