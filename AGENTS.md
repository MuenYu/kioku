# Kioku agent guide

Kioku (記憶, "memory") is a spaced-repetition flashcard app. AI agents write all of the code; a human sets
requirements, discusses design and reviews pull requests. Read this file before every task.

## Repository map

| Path | What | Verify with |
|---|---|---|
| `crates/kioku-core` | Pure Rust: data model, FSRS scheduling, SQLite storage, archive import/export, merge | `cargo test -p kioku-core` |
| `app/` | NSH app (TSX UI) and its `ext/` crate binding `kioku-core` | `nsh test` |
| `docs/contracts/` | Contracts between modules. The only interface `app/` may rely on | review |
| `docs/decisions.md` | Settled technical decisions. Do not reopen them in a PR | review |

## Picking up work

- Implement only issues labelled `agent-ready`. Never implement `idea` or `needs-design` issues; you may comment
  on them with analysis or design proposals.
- When you start, move the issue to `in-progress`; when your draft PR is up, move it to `needs-review`.
- Every PR links its issue (`Fixes #N`), is opened as a draft, and states how it was verified.
- Commit messages and PR titles follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/):
  `<type>(<scope>)!: <description>`. Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`,
  `ci`, `chore`, `revert`. Scopes are optional: `core`, `app`, `server`, `deps`. A breaking change adds `!` and a
  `BREAKING CHANGE:` footer. CI checks every commit subject and the PR title.
- If the acceptance criteria are ambiguous or conflict with `docs/decisions.md` or a contract, stop and ask on the
  issue instead of guessing.

## Hard rules

1. **Contracts.** Changing anything in `docs/contracts/` (or the public API of `kioku-core` it describes) needs its
   own issue and human approval first.
2. **Pinned versions.** NSH is pinned to `v0.7.2`; `fsrs` to `=6.6.2`. Never upgrade either as a side effect.
   An upgrade is its own issue: read the release's Breaking Changes, migrate, and pass all tests.
3. **Framework bugs.** If NSH misbehaves, write a minimal reproduction and open an upstream issue at
   `longbridge/nsh`, linking it from our issue. Do not pile up workarounds; a workaround needs a comment linking
   the upstream issue.
4. **No Anki code.** Anki is AGPL. Do not copy code from `ankitects/anki`. Using `fsrs-rs` (BSD-3-Clause) is fine.
5. **Tests are not negotiable.** Never delete or weaken a test to make CI pass. Core logic changes come with
   tests. Time-dependent logic takes `now` as a parameter; tests never sleep or read the wall clock.
6. **Core stays pure.** `kioku-core` must not depend on NSH, UI code, networking or global state.
7. **Data safety first.** Anything touching storage, import/export or merging needs a round-trip test. Imported
   archives are untrusted input.

## Resource limits (many agents share one machine)

- Run the narrowest check first (`cargo test -p kioku-core <name>`), the full suite before pushing.
- Do not start long-running dev servers or simulators you do not need; stop them when done.
- Prefer a shared `CARGO_TARGET_DIR` and `sccache` when available.

## Language

Code, comments, commits, PRs and docs are in English. Issues may be in Chinese or English.
