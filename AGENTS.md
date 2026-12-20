# AGENTS.md

Guidance for coding agents, whichever tool you use. (`CLAUDE.md` only imports this file: make changes here.)

Project: Aux Royale, a browser-based multiplayer music game. Read `docs/architecture.md` and `CONTRIBUTING.md` first.

## Workflow rules (must follow)

- All work is tracked as GitHub issues in milestones (`Sprint N: ...`) and on the "Aux Royale" project board.
- Branch from `develop` as `<type>/<issue#>-<slug>`; PR back into `develop` with `Closes #N`; squash merge.
- PR titles use Conventional Commits with scope (`engine|worker|web|music|ci|deps|docs`).
- Move board items: In Progress when starting, In Review when PR opens, Done on merge.
- The maintainer's own agents may merge chore/foundation PRs after CI is green; anyone else's leave merging to the maintainer. PRs labeled `needs-owner-approval`
  (game rules, scoring, UX, player-visible behavior) and release PRs (`develop → main`) are merged by the owner only.
- Issues labeled `needs-input` have open questions for the owner: ask, don't guess.

## Code rules

- Game logic lives only in `packages/shared` as pure functions (no I/O, no Date.now/Math.random; inject clock and seeded RNG).
- Server sends per-player projected views; never leak hidden info (picks, unrevealed votes, seed) to clients.
- Secrets (Spotify client secret, YouTube API key) only in the Worker (`.dev.vars` locally, `wrangler secret` in prod).

## Commands

- `npm install`: install all workspaces
- `npm run dev`: web + worker locally
- `npm run lint` · `npm run typecheck` · `npm test` · `npm run build`
- `npm run e2e`: three-browser games of every mode against `wrangler dev`, with Spotify replaced by fixtures (needs Chrome; runs in CI).
- `npm run screenshots`: refresh `docs/screenshots/` (needs `npm run dev` running and Chrome). Do this in any PR that visibly changes the UI, so the README stays current.

## Writing style

- Relaxed, friendly voice with a little personality in UI copy and docs; clear and plain in issues and PRs. Not generic corporate, but no emoji spam, novelty names or hype.
- Sample and test data use plain generic names (Alice, Bob, Carol). Never use the owner's name.
