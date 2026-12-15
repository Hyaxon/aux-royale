# CLAUDE.md

Project: Song Showdowns, an online music party game. Read `docs/architecture.md` and `CONTRIBUTING.md` first.

## Workflow rules (must follow)

- All work is tracked as GitHub issues in milestones (`Sprint N: ...`) and on the "Song Showdowns" project board.
- Branch from `develop` as `<type>/<issue#>-<slug>`; PR back into `develop` with `Closes #N`; squash merge.
- PR titles use Conventional Commits with scope (`engine|worker|web|music|ci|deps|docs`).
- Move board items: In Progress when starting, In Review when PR opens, Done on merge.
- Claude may merge chore/foundation PRs after CI is green. PRs labelled `needs-owner-approval`
  (game rules, scoring, UX, player-visible behaviour) and release PRs (`develop → main`) are merged by the owner only.
- Issues labelled `needs-input` have open questions for the owner: ask, don't guess.

## Code rules

- Game logic lives only in `packages/shared` as pure functions (no I/O, no Date.now/Math.random; inject clock and seeded RNG).
- Server sends per-player projected views; never leak hidden info (picks, unrevealed votes, seed) to clients.
- Secrets (Spotify client secret, YouTube API key) only in the Worker (`.dev.vars` locally, `wrangler secret` in prod).

## Commands

- `npm install`: install all workspaces
- `npm run dev`: web + worker locally
- `npm run lint` · `npm run typecheck` · `npm test` · `npm run build`
