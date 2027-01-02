# Shared scenarios

Both files are copied from `Proviso-contracts/scenarios/` at commit `eb692fcf98be95a5b31316c4798ce03affab20cb` (pull request #91).

- `scenarios.json`: the 15 scenarios from `PRD.md` appendix A as contract calls. The mock
  replays them in `test/scenarios.test.ts` (S-04).
- `trace.json`: what the contract did after every step, recorded by the contract's own test
  runner. `test/parity.test.ts` replays the same steps on the mock and compares every step
  with it (S-12).

Never edit them here. Update the copy and the commit above together.
