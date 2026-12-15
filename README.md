# kioku Node lab

An orphan branch of `MuenYu/kioku` used to experiment with an agent-led development workflow.
It shares no history with `main` and never merges into it.

It reimplements part of the `kioku-core` contract (storage, scheduling, media) in TypeScript on Node 26,
with `ts-fsrs` (FSRS-6) and `better-result`. Every PR in this experiment targets `lab/node-core`.

The API contract is in [`docs/contracts/core-api.md`](docs/contracts/core-api.md); agent rules are in
[`AGENTS.md`](AGENTS.md).

```sh
npm ci && npx tsc --noEmit && npm test
```
