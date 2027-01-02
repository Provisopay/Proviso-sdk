# Quick start

Task: S-15. From a clean clone to a full purchase in a few minutes. Every command here was run from a clean clone before this page was written; the check command is the last step.

## 1. Install

Needs Node 22 or later and [pnpm](https://pnpm.io/installation). Node 24 is what the maintainers use.

```bash
git clone https://github.com/Provisopay/Proviso-sdk.git
cd Proviso-sdk
pnpm setup:dev
```

`pnpm setup:dev` installs exactly what the lockfile says. If it fails with a message about `engines`, your Node is older than 22: install a newer one from [nodejs.org](https://nodejs.org) and run it again.

## 2. Run the purchase on the mock

The mock is the contract in memory, behind the same interface as the real client. No wallet, no network, no money.

```bash
pnpm example:full-loop --mock
```

It prints the budget after every step and ends with:

```
result: 600 available, 0 reserved, 400 spent, seller +400. Correct.
```

That line is the one result this project must never change ([ARCHITECTURE_ESSENTIALS.md](ARCHITECTURE_ESSENTIALS.md), "Test that must always pass"): allocate 1,000, order 10 at 50, accept 8, close.

## 3. Read a budget and submit an order in code

Amounts are `bigint` in the token's smallest unit. There is no `number` anywhere near money ([Constraints.md](Constraints.md) M6).

```ts
import { MockOrgClient } from "@proviso/sdk";

const admin = "G...";    // any well-formed address
const finance = "G...";
const requester = "G...";
const receiver = "G...";
const seller = "G...";
const arbiter = "G...";

const org = new MockOrgClient({ admin });
org.mint(finance, 1_000n);
const [budgetId] = org.seed({
  members: [
    { address: finance, roles: ["finance"] },
    { address: requester, roles: ["requester"] },
    { address: receiver, roles: ["receiver"] },
  ],
  deposits: [{ from: finance, amount: 1_000n }],
  budgets: [{ by: finance, allocate: 1_000n }],
});

const budget = await org.budget(budgetId);
console.log(budget.available, budget.reserved, budget.spent); // 1000n 0n 0n

// An action only builds and simulates. Nothing changes until it is submitted.
const handle = await org.submitPo(requester, {
  budgetId,
  receiver,
  seller,
  arbiter,
  lines: [{ quantity: 10n, unitPrice: 50n }],
  approvalExpiresAt: org.clock.now() + 86_400,
  deliveryDeadline: org.clock.now() + 30 * 86_400,
  metadataHash: "07".repeat(32), // see metadataHash() for the real one
});
const poId = await org.submit(handle); // 1n
```

Every action on `OrgClient` returns a `TxHandle`: `xdr` is the unsigned transaction and `simulated` is what the contract predicted. With the real client (`createOrgClient`) the wallet signs `xdr`, then `submitOnce` sends it and `track` waits for the result. Reread the contract afterwards; the prediction is not the result ([Constraints.md](Constraints.md) A4). The mock replaces signing with `org.submit(handle)`.

A call the contract would refuse throws a `ProvisoError` with the contract's number, a plain message and a next step. Never show the number alone.

## 4. Run the purchase on testnet

This deploys a token and a fresh organization contract with throwaway keys, so it cannot touch anyone's money. It needs the contract's Wasm file, built in [Proviso-contracts](https://github.com/Provisopay/Proviso-contracts) with `make build`, or downloaded from a release.

```bash
ORG_WASM=../Proviso-contracts/target/wasm32v1-none/release/proviso_org.wasm pnpm example:full-loop
```

It funds nine accounts through Friendbot, deploys, then runs the same steps as the mock and prints the contract address and an explorer link. About two minutes.

Accepting 8 of 10 leaves the delivery contestable for the contest window, and the contract keeps every window at one day or more. So the script ends with the seller closing the order, which is allowed at any time and gives the same totals. `--finance-close` waits for the windows instead, which on testnet is a day. On the mock the clock is virtual and that path runs in milliseconds ([examples/full-loop.test.ts](../examples/full-loop.test.ts)).

### Unknown results

A transaction is sent exactly once. If the network does not answer, the script stops with exit code 3 and the transaction hash. It never sends again, because the first send may have gone through ([Constraints.md](Constraints.md) A5). Look the hash up on the explorer before doing anything else. `submitOnce` and `track` in [src/tx/track.ts](../src/tx/track.ts) are the same rule for apps.

## 5. Watch it on a screen

```bash
pnpm demo
```

Opens nothing by itself: it prints `http://127.0.0.1:4173/`. The page steps through the purchase on the mock with two buttons, fits a 360 px screen and works with a keyboard. See [examples/demo-screen/README.md](../examples/demo-screen/README.md).

## 6. Run the checks

```bash
pnpm check
```

Runs lint, type checks, the generated-bindings check and every test, which is what CI runs. The tests include the 15 scenarios from PRD appendix A on the mock and a step-by-step comparison with the contract's own record of those scenarios ([test/scenarios/README.md](../test/scenarios/README.md)).

## Common problems

| What you see | Why | What to do |
|---|---|---|
| `ERR_PNPM_UNSUPPORTED_ENGINE` or `engines` warning | Node older than 22 | Install Node 22 or later |
| `Could not fund G... on testnet` | Friendbot rate-limits, or testnet is down | Wait a minute and run again; check [status.stellar.org](https://status.stellar.org) |
| `pnpm check` fails with formatting errors on Windows | Git converted line endings to CRLF in a clone made before `.gitattributes` existed | Run `git add --renormalize . && git checkout -- .` or clone again |
| `ENOENT ... proviso_org.wasm` | `ORG_WASM` does not point at the built contract | Build it in Proviso-contracts or set `ORG_WASM` |
| Everything on testnet disappeared | Testnet is reset every few months ([Stellar docs](https://developers.stellar.org/docs/learn/fundamentals/networks#testnet)) | Run the script again; it deploys fresh each time |
| `UnknownOutcomeError` with a hash | No answer from the network | Look the hash up; do not rerun blindly, the first send may have worked |
| `ArchivedEntryError` | An entry nobody touched for a long time was archived | Restore it with `restoreIfNeeded` (S-10), then read again |
| A `ProvisoError` with a number | The contract refused the call | Read `message` and `nextStep`; the numbers are in [src/errors/messages.ts](../src/errors/messages.ts) |

## Read next

- [README.md](../README.md): what is in the package and where
- [ARCHITECTURE_ESSENTIALS.md](ARCHITECTURE_ESSENTIALS.md): the design in two pages
- [ROADMAP.md](https://github.com/Provisopay/Proviso-contracts/blob/main/ROADMAP.md): what is still to do (the SDK tasks start with S-)
