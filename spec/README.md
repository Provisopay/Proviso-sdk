# Pinned contract spec

`org.v1.json` is the frozen interface of the org contract, copied from
`Proviso-contracts/spec/org.v1.json` at commit `eb692fcf98be95a5b31316c4798ce03affab20cb` (branch `feat/org-contract`,
pull request #91). It is the only input of `pnpm generate`, which writes
`src/generated/org.ts`. CI runs `pnpm generate:check` and fails when the generated file
differs from this spec.

To move to a new contract release: copy the new spec here, run `pnpm generate`, fix what
breaks, and record the commit above.
