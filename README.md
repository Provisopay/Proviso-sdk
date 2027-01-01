# Proviso SDK

TypeScript access to [Proviso](https://github.com/Provisopay/Proviso-contracts) contracts: purchasing and budgeting on Stellar. The API and web app reach contracts only through this package.

> **Status: scaffold.** Types and the client interface exist. Amounts, hashing, checks and transactions throw a "not implemented" error.

## What it will do

- Build transactions for the user's own wallet to sign. It never holds a private key
- Check that a contract and token are genuine before a seller relies on them
- Convert amounts exactly, using `bigint` and never `number`
- Provide an in-memory mock with the same interface, for building screens without a network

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
| `pnpm check` | Everything CI runs: lint, types and tests |
| `pnpm test` | Tests only |
| `pnpm format` | Fixes formatting |

## Tests

`pnpm check` passes today. One real test checks the role values. The rest are marked `todo` until the features exist.

## Deployment

Not published to npm. Publishing a test version is task S-16.

## Layout

| Path | Contents |
|---|---|
| `src/client.ts`, `src/types.ts` | The client interface and data models |
| `src/tx/`, `src/hash/`, `src/verify/`, `src/mock/` | Changes need maintainer approval |
| `src/evidence/`, `src/errors/` | Open to contributors |
| `examples/` | The full purchase and demo screen, not built yet |

## Environment variables

Copy `.env.example` to `.env`. Never commit `.env`.

| Variable | Purpose |
|---|---|
| `STELLAR_NETWORK` | Network name. Use `testnet` |
| `STELLAR_RPC_URL` | Stellar RPC server |
| `ORG_CONTRACT_ID` | Address of an organization contract |

Nothing reads these yet.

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

No license has been chosen yet (P-09 in the roadmap). Until then, all rights are reserved and outside contributions cannot be merged.
