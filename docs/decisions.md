# Decisions

Settled decisions. Changing one needs an issue and human approval.

## Scope

- Personal project with one user; total data stays under 5 GB.
- Anki-like, but no Anki import and no migration of existing Anki data.
- No in-app AI features for now.
- macOS first. Other platforms (iOS, Android, Windows, Linux, web) come later and must stay possible.

## Client

- NSH, pinned to `v0.7.2`. No fallback framework.
- UI is a thin layer over `kioku-core`; all domain logic lives in the core.

## Core

- Pure Rust crate, `kioku-core`, tested with `cargo test`.
- Scheduling with `fsrs` (`fsrs-rs`) pinned to `=7.0.0` (FSRS-7). Chosen because it is a stable release and
  [srs-benchmark](https://github.com/open-spaced-repetition/srs-benchmark) shows optimised FSRS-7 beating
  FSRS-6 on Log Loss, RMSE(bins) and AUC, and it models same-day reviews. FSRS-7 with default parameters is weaker
  than optimised FSRS-6, so per-user parameter optimisation is a priority. Stored FSRS parameters record the model
  version they belong to. Scheduling state is derived from review logs, so a future algorithm change needs no data
  migration.
- Local storage is SQLite. IDs are UUIDv7 strings; timestamps are Unix milliseconds (UTC).

## Data and sync

- Review logs are append-only and are never edited; merging takes their union.
- A card's scheduling state is derived from its review log and can always be recomputed.
- Content edits (decks, cards) merge last-write-wins on `updated_at`; deletions are tombstones (`deleted_at`).
- Media files are named by content hash (`<sha256>.<ext>`) and never change.
- Backup, restore and export share one archive format: a zip of `manifest.json`, the SQLite database and the media
  files (see `docs/contracts/archive-format.md`).

## Backend (later)

- Cloudflare Workers in TypeScript with Hono; D1 with plain SQL migrations (no ORM); R2 for media with presigned
  uploads.

## Process

- Tickets are GitHub Issues with a label state machine: `idea` → `needs-design` → `agent-ready` → `in-progress`
  → `needs-review`. Agents implement only `agent-ready`.
- PR checks: `cargo test` for the core, `nsh test` headless plus a macOS smoke test for the app. Other platforms
  are checked by hand before a release.
