# Contributing & Workflow

Aux Royale is built with a lightweight **Scrum-style agile process** run entirely on GitHub.

Using a coding agent? The rules it should follow are in [`AGENTS.md`](AGENTS.md), which most tools read on their own. Claude Code gets the same file through `CLAUDE.md`.

## Planning

| Concept             | Where it lives                                                                         |
| ------------------- | -------------------------------------------------------------------------------------- |
| Product backlog     | GitHub Issues (label `type:*`, `area:*`)                                               |
| Sprint              | GitHub Milestone (`Sprint N: <goal>`), ~1 week                                         |
| Board               | GitHub Project "Aux Royale" (Todo → In Progress → In Review → Done)                    |
| Estimate            | `size:S` (≤½ day) · `size:M` (~1 day) · `size:L` (2–3 days, consider splitting)        |
| Definition of Ready | User story + acceptance criteria + no open `needs-input` questions                     |
| Definition of Done  | Acceptance criteria met, tests added, CI green, docs updated, PR merged into `develop` |

Every change starts as an issue. No issue, no branch.

## Branching strategy

```
main ─────●───────────────●──────────── production (deployed)
           \             / \
develop ────●──●──●──●──●───●────────── integration (default branch)
             \  /  \  /
   feat/12-lobby-join   fix/31-reconnect
```

| Branch                          | Purpose                                            | Branches from | Merges into                          | Merge style  |
| ------------------------------- | -------------------------------------------------- | ------------- | ------------------------------------ | ------------ |
| `main`                          | Production. Always deployable. Tagged per release. | —             | —                                    | —            |
| `develop`                       | Integration branch and **GitHub default branch**.  | `main`        | `main` (release PR)                  | merge commit |
| `feat/<issue>-<slug>`           | New functionality                                  | `develop`     | `develop`                            | squash       |
| `fix/<issue>-<slug>`            | Bug fix                                            | `develop`     | `develop`                            | squash       |
| `chore/<issue>-<slug>`          | Tooling, CI, deps, infra                           | `develop`     | `develop`                            | squash       |
| `docs/`, `refactor/`, `test/`   | As named                                           | `develop`     | `develop`                            | squash       |
| `hotfix/<issue>-<slug>`         | Urgent production fix                              | `main`        | `main`, then back-merge to `develop` | squash       |
| `release/sprint-<n>` (optional) | Stabilise a sprint before release                  | `develop`     | `main`                               | merge commit |

`develop` is the default branch so that `Closes #N` in a PR auto-closes the issue when it merges.

### Release flow (end of each sprint)

1. Open a PR `develop → main` titled `release: Sprint N`.
2. CI green + owner approval → merge (merge commit, not squash).
3. Tag `vX.Y.0` on `main` and publish GitHub release notes. Production deploys from `main`.

## Commits & PRs

- **Conventional Commits** for commit messages and PR titles: `feat(engine): add seeded sampler (#10)`.
  Scopes: `engine`, `worker`, `web`, `music`, `ci`, `deps`, `docs`.
- One issue per PR. PR body must contain `Closes #<issue>`.
- Keep PRs small (aim for < 400 changed lines excluding lockfiles).
- CI (lint, typecheck, test, build, and the end-to-end games) must pass before merging.
- `npm run e2e` runs the end-to-end games locally: three browsers play each game against `wrangler dev`, with Spotify replaced by fixed test data (`MUSIC_FIXTURES=1`). It uses the Chrome you already have.

## Review & merge policy

| PR kind                                                                                                                    | Who merges                                                                |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Foundation / tooling / infra / core plumbing (`type:chore`, early `type:feature` with no player-facing behavior decisions) | The maintainer or their coding agent, after CI is green and a self-review |
| Anything labeled **`needs-owner-approval`**: game rules, scoring, UX flows, player-visible behavior changes                | Repository owner approves and merges                                      |
| Release PRs `develop → main`                                                                                               | Repository owner                                                          |

As the project matures, the balance shifts toward owner approval.

## Branch protection

| Branch    | Protection                                                                                                                                                                                                                                         |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main`    | Repository **ruleset**: no direct pushes (admins included), no force pushes or deletion. Changes only through a PR with CI passing, branch up to date, and code-owner (`@Hyaxon`) approval. Admins may bypass the approval only when merging a PR. |
| `develop` | Branch protection: CI must pass and the branch must be up to date before merging. No force pushes or deletion.                                                                                                                                     |

Agents push over SSH (`git@github-agents:...`) and never push to `main` directly.
