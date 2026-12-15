# Agent instructions: `lab/node-core`

This is an experimental orphan branch of `MuenYu/kioku`. It never merges into `main`, and `main`'s rules and
toolchain (Rust, `nsh`) do not apply here. It reimplements part of the `kioku-core` contract in TypeScript on
Node 26 (ESM) with `ts-fsrs` (FSRS-6) and `better-result` 3.x.

## Authority

- The plan approved by the Lead is the scope. Do not add features or change the PR split on your own.
- `docs/contracts/core-api.md` and the signatures in `src/` (pinned by `test/contract-types.test.ts`) are the
  contract. To change a signature, an error union or a rule, ask the Lead first.

## Workflow

- Commit messages and PR titles follow [Conventional Commits](https://www.conventionalcommits.org/)
  (`feat:`, `fix:`, `docs:`, `test:`, `build:`, `ci:`, `chore:`, ...). CI checks the PR title and every commit
  subject.
- Every PR targets `lab/node-core` (or the PR below it in a `gh stack`) and is opened as a draft. Only the user
  marks a PR ready or merges it. No force push.
- Never delete or weaken a test to make it pass.
- Tests never sleep and never read the clock: pass `now` explicitly and use fixed timestamps.

## Local verification

Run before every push; CI runs the same steps:

```sh
npm ci && npx tsc --noEmit && npm test
```

Source is TypeScript executed directly by Node's type stripping, so only erasable syntax is allowed (no `enum`,
`namespace` or constructor parameter properties). Relative imports use the `.ts` extension; type-only imports use
`import type`.
