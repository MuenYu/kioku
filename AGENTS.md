# Agent instructions: kioku Node lab

This is the `lab/node-core` branch of `MuenYu/kioku`: an orphan, experimental branch that shares no history with
`main` and never merges into it. Ignore `main`'s `AGENTS.md` and its Rust code; nothing here changes `main`.

## Source of truth

- The plan approved by the Lead task defines scope, PR split and merge order. Follow it; do not widen it.
- `docs/contracts/core-api.md` and the public types in `src/` are the contract. Changing either (signatures, error
  unions, behaviour, dependencies) needs the Lead task's approval first. Ask; do not decide alone.

## Rules

- Commits and PR titles use Conventional Commits: `<type>(<scope>)!: <description>`, with type one of `feat`, `fix`,
  `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`. CI checks every commit and the title.
- Open every PR as a draft against `lab/node-core` (or stacked on the PR it depends on).
- Never delete or weaken a test to make it pass.
- Time-dependent logic takes `now` as a parameter. Code never reads the clock; tests never sleep and never read the
  clock.
- Expected failures return `Err`; only bugs throw.
- Dependencies are installed in the project only (`package.json`), never globally.

## Local verification

```sh
npm ci
npx tsc --noEmit
npm test
```
