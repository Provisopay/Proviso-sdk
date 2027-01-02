# Proviso SDK

TypeScript access to [Proviso](https://github.com/Provisopay/Proviso-contracts) contracts: purchasing and budgeting on Stellar. The API and web app reach contracts only through this package.

> **Status: pre-release.** Everything below works against the contract in [Proviso-contracts#91](https://github.com/Provisopay/Proviso-contracts/pull/91). Not published to npm yet.

New here? Read the [quick start](docs/quick-start.md).

## What it does

- Builds transactions for the user's own wallet to sign. It never holds a private key
- Reads the contract's budgets, orders and deliveries straight from the ledger
- Sends a signed transaction exactly once and tracks it; an unknown result is looked up, never resent
- Checks that a contract, its token, an order and a payout account are genuine before a seller relies on them
- Converts amounts exactly, using `bigint` and never `number`
- Provides an in-memory mock with the same interface, checked step by step against the contract's own test record
- Decodes every contract event for the indexer

| Repository | Job |
|---|---|
| [Proviso-contracts](https://github.com/Provisopay/Proviso-contracts) | The rules and the money |
| **Proviso-sdk** (this one) | Safe access to the contract |
| [Proviso-api](https://github.com/Provisopay/Proviso-api) | Private details, search and indexing |
| [Proviso-web](https://github.com/Provisopay/Proviso-web) | The app people use |

## Install

Needs Node 22 or later and [pnpm](https://pnpm.io/installation).

```bash
git clone https://github.com/Provisopay/Proviso-sdk.git
cd Proviso-sdk
pnpm setup:dev
```

## Usage

| Command | What it does |
|---|---|
| `pnpm check` | Everything CI runs: lint, types, generated bindings and tests |
| `pnpm test` | Tests only |
| `pnpm format` | Fixes formatting |
| `pnpm generate` | Rebuilds `src/generated/org.ts` from `spec/org.v1.json` |
| `pnpm example:full-loop --mock` | The full purchase on the mock; without `--mock`, on testnet |
| `pnpm demo` | The demo screen on `http://127.0.0.1:4173/` |

## Tests

`pnpm check` passes. The tests include the 15 scenarios from PRD appendix A on the mock (`test/scenarios.test.ts`) and a comparison of every step with the contract's own record (`test/parity.test.ts`). See `test/scenarios/README.md`.

## Deployment

Not published to npm. Publishing a test version is task S-16.

## Layout

| Path | Contents |
|---|---|
| `src/client.ts`, `src/types.ts` | The client interface and data models |
| `src/client/` | The real client: views from the ledger, actions as unsigned transactions |
| `src/generated/` | Types and tables generated from `spec/org.v1.json`. Do not edit; run `pnpm generate` |
| `src/events/` | Event decoding for the indexer |
| `src/tx/`, `src/hash/`, `src/verify/`, `src/mock/` | Changes need maintainer approval |
| `src/evidence/`, `src/errors/` | Open to contributors |
| `examples/` | The full purchase (`full-loop.ts`) and the demo screen |
| `test/scenarios/` | The shared scenario file and the contract's trace, pinned to one contract commit |

## Environment variables

Copy `.env.example` to `.env`. Never commit `.env`.

| Variable | Purpose |
|---|---|
| `STELLAR_NETWORK` | Network name. Use `testnet` |
| `STELLAR_RPC_URL` | Stellar RPC server |
| `ORG_CONTRACT_ID` | Address of an organization contract |
| `ORG_WASM` | Path to the built contract, for `pnpm example:full-loop` |
| `FULL_LOOP_DEADLINE_SECS` | Delivery deadline for that example, in seconds from now (default 150) |

Only the full-loop example reads these.

## Contributing

1. Pick an issue labelled [`ready`](https://github.com/Provisopay/Proviso-sdk/issues?q=is%3Aopen+label%3Aready). Nothing blocks those.
2. Wait to be assigned.
3. Read [CONTRIBUTING.md](CONTRIBUTING.md) and [the limits](docs/Constraints.md) first.

Please follow the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems [privately](SECURITY.md).

## Read next

- [Architecture essentials](docs/ARCHITECTURE_ESSENTIALS.md): the design in two pages
- [Full architecture](https://github.com/Provisopay/Proviso-contracts/blob/main/docs/ARCHITECTURE.md), [data flows](https://github.com/Provisopay/Proviso-contracts/blob/main/docs/FLOW.md) and [requirements](https://github.com/Provisopay/Proviso-contracts/blob/main/docs/PRD.md)
- [Roadmap](https://github.com/Provisopay/Proviso-contracts/blob/main/ROADMAP.md): all remaining work
- [AGENTS.md](AGENTS.md): rules for coding agents

## License

[Apache-2.0](LICENSE).
