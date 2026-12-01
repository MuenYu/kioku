# Kioku

Kioku (記憶, "memory") is a spaced-repetition flashcard app built as an experiment in AI-led development:
agents implement, test and debug everything; a human sets direction and reviews.

- Scheduling: [FSRS](https://github.com/open-spaced-repetition/fsrs-rs)
- Client: [NSH](https://github.com/longbridge/nsh), macOS first, other platforms later
- Sync backend (later): Cloudflare Workers, D1 and R2

Start with [`AGENTS.md`](AGENTS.md), [`docs/decisions.md`](docs/decisions.md) and
[`docs/contracts/core-api.md`](docs/contracts/core-api.md).
