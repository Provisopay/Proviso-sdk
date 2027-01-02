// Task: S-13. One command: fund, order, approve twice, acknowledge, deliver, accept 8 of
// 10, close. Expect 600 available, 0 reserved, 400 spent and the seller 400 richer.
//
//   ORG_WASM=../Proviso-contracts/target/wasm32v1-none/release/proviso_org.wasm \
//   pnpm example:full-loop
//
// Everything runs on testnet with fresh accounts funded by Friendbot. The script deploys
// its own token and its own organization contract, so nothing it does can touch anyone
// else's money. It never takes a key from the outside: every key is generated here and
// thrown away at the end.
//
// The purchase itself is in `fullLoop`, written against the public client interface, so
// full-loop.test.ts runs the same steps on the mock in milliseconds. Only `main` knows
// about testnet.
//
// Closing without a long wait: accepting 8 of 10 leaves the delivery contestable for the
// contest window, and Finance may close only after both that window and the delivery
// deadline have passed. The contract keeps every window at one day or more, so on testnet
// that close is a day away. The script therefore ends with `seller_close` by default:
// the seller may close at any time, giving up the two undelivered chairs, and the totals
// end the same: 600, 0, 400. Pass `--finance-close` to wait for the windows instead; the
// order is submitted with a deadline `FULL_LOOP_DEADLINE_SECS` after now (default 150 s)
// and the script sleeps until the later of the deadline and the contest window. On the
// mock the clock is virtual, so full-loop.test.ts runs that path in milliseconds.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Address,
  Asset,
  BASE_FEE,
  hash,
  Keypair,
  Networks,
  Operation,
  rpc,
  type Transaction,
  TransactionBuilder,
  type xdr,
} from "@stellar/stellar-sdk";
import { decode, encode } from "../src/client/codec.ts";
import { createOrgClient } from "../src/client/index.ts";
import type { OrgClient, TxHandle } from "../src/client.ts";
import { ProvisoError } from "../src/errors/index.ts";
import { MockOrgClient } from "../src/mock/index.ts";
import { buildAndSimulate } from "../src/tx/build.ts";
import { type Clock, submitOnce, systemClock, track } from "../src/tx/track.ts";
import type { Address as Addr, Role } from "../src/types.ts";

export const EXPECTED = { available: 600n, reserved: 0n, spent: 400n, sellerGain: 400n };
export const HASH = "07".repeat(32);

export type RoleName =
  "admin" | "finance" | "requester" | "approver1" | "approver2" | "receiver" | "seller" | "arbiter";

export interface Totals {
  available: bigint;
  reserved: bigint;
  spent: bigint;
  seller: bigint;
}

/** What `fullLoop` needs from the outside. `main` builds one for testnet, the test for the mock. */
export interface LoopContext {
  client: OrgClient;
  actors: Record<RoleName, Addr>;
  /** Runs a built call for real, signed by the named role. Throws if it fails. */
  execute<T>(handle: TxHandle<T>, signer: RoleName): Promise<T>;
  /** The seller's token balance, read from the chain. */
  sellerBalance(): Promise<bigint>;
  clock: Clock;
  /** Seconds between now and the delivery deadline at submission. */
  deadlineSecs: number;
  /** Wait for the deadline and the contest window, then close as Finance. Default: the seller closes at once. */
  financeClose?: boolean;
  log(line: string): void;
}

export class WrongResultError extends Error {
  readonly got: Totals;
  readonly sellerStart: bigint;
  constructor(got: Totals, sellerStart: bigint) {
    super(
      `Expected available ${EXPECTED.available}, reserved ${EXPECTED.reserved}, spent ${EXPECTED.spent}, seller +${EXPECTED.sellerGain}; ` +
        `got ${got.available}, ${got.reserved}, ${got.spent}, seller +${got.seller - sellerStart}.`,
    );
    this.name = "WrongResultError";
    this.got = got;
    this.sellerStart = sellerStart;
  }
}

async function totals(ctx: LoopContext, budgetId: number): Promise<Totals> {
  const b = await ctx.client.budget(budgetId);
  return {
    available: b.available,
    reserved: b.reserved,
    spent: b.spent,
    seller: await ctx.sellerBalance(),
  };
}

function show(ctx: LoopContext, step: string, t: Totals): void {
  ctx.log(
    `${step.padEnd(34)} available ${String(t.available).padStart(5)}  reserved ${String(t.reserved).padStart(5)}  spent ${String(t.spent).padStart(5)}  seller ${t.seller}`,
  );
}

/**
 * The purchase, step by step, through the public client. Returns the final totals and
 * throws `WrongResultError` if they are not the canonical ones.
 */
export async function fullLoop(ctx: LoopContext): Promise<Totals> {
  const { client: c, actors: a } = ctx;
  const run = <T>(handle: Promise<TxHandle<T>>, signer: RoleName) =>
    handle.then((h) => ctx.execute(h, signer));

  const members: [RoleName, Role[]][] = [
    ["finance", ["finance"]],
    ["requester", ["requester"]],
    ["approver1", ["approver"]],
    ["approver2", ["approver"]],
    ["receiver", ["receiver"]],
  ];
  for (const [who, roles] of members) await run(c.setMember(a.admin, a[who], roles), "admin");
  ctx.log("members set: Finance, Requester, two Approvers, Receiver");

  await run(c.deposit(a.finance, 1_000n), "finance");
  const budgetId = await run(c.createBudget(a.finance, HASH), "finance");
  await run(c.allocate(a.finance, budgetId, 1_000n), "finance");
  const sellerStart = await ctx.sellerBalance();
  show(ctx, "allocate 1,000", await totals(ctx, budgetId));

  const now = ctx.clock.now();
  const poId = await run(
    c.submitPo(a.requester, {
      budgetId,
      receiver: a.receiver,
      seller: a.seller,
      arbiter: a.arbiter,
      lines: [{ quantity: 10n, unitPrice: 50n }],
      approvalExpiresAt: now + Math.max(30, Math.floor(ctx.deadlineSecs / 2)),
      deliveryDeadline: now + ctx.deadlineSecs,
      metadataHash: HASH,
    }),
    "requester",
  );
  show(ctx, `submit order ${poId}: 10 x 50`, await totals(ctx, budgetId));

  await run(c.approvePo(a.approver1, poId), "approver1");
  show(ctx, "first approval", await totals(ctx, budgetId));
  await run(c.approvePo(a.approver2, poId), "approver2");
  show(ctx, "second approval (reserves 500)", await totals(ctx, budgetId));

  await run(c.acknowledgePo(a.seller, poId), "seller");
  show(ctx, "seller acknowledges", await totals(ctx, budgetId));

  await run(c.submitDelivery(a.seller, poId, [10n], HASH), "seller");
  show(ctx, "deliver 10", await totals(ctx, budgetId));
  await run(c.reviewDelivery(a.receiver, poId, [8n], HASH), "receiver");
  show(ctx, "accept 8 (pays 400)", await totals(ctx, budgetId));

  if (ctx.financeClose === true) {
    const po = await c.po(poId);
    const delivery = await c.delivery(poId, po.deliveryCount);
    const until = Math.max(po.deliveryDeadline, delivery.contestEndsAt ?? 0) + 5;
    const wait = until - ctx.clock.now();
    if (wait > 0) {
      ctx.log(`waiting ${wait} s for the delivery deadline and the contest window to pass`);
      await ctx.clock.sleep(wait * 1000);
    }
    await run(c.closePo(a.finance, poId), "finance");
    show(ctx, "Finance closes after deadline", await totals(ctx, budgetId));
  } else {
    await run(c.sellerClose(a.seller, poId), "seller");
    show(ctx, "seller closes, giving up 2", await totals(ctx, budgetId));
  }

  const final = await totals(ctx, budgetId);
  const po = await c.po(poId);
  const ok =
    final.available === EXPECTED.available &&
    final.reserved === EXPECTED.reserved &&
    final.spent === EXPECTED.spent &&
    final.seller - sellerStart === EXPECTED.sellerGain &&
    po.status === "Closed";
  if (!ok) throw new WrongResultError(final, sellerStart);
  ctx.log("result: 600 available, 0 reserved, 400 spent, seller +400. Correct.");
  return final;
}

// Testnet wiring below. Nothing above this line touches the network.

export interface TestnetOptions {
  rpcUrl: string;
  networkPassphrase: string;
  wasmPath: string;
  friendbotUrl?: string;
  deadlineSecs: number;
  financeClose: boolean;
  log(line: string): void;
}

export class UnknownOutcomeError extends Error {
  readonly hash: string;
  constructor(hash: string, detail: string) {
    super(
      `The result of transaction ${hash} is unknown: ${detail}. It was sent once and will not be sent again. Look it up with the hash before doing anything else.`,
    );
    this.name = "UnknownOutcomeError";
    this.hash = hash;
  }
}

export class FundingError extends Error {
  readonly address: string;
  constructor(address: string, detail: string) {
    super(
      `Could not fund ${address} on testnet: ${detail}. Friendbot limits how often one address can be funded; wait a minute and try again, or check https://status.stellar.org.`,
    );
    this.name = "FundingError";
    this.address = address;
  }
}

/** Sends a signed transaction once and waits for the network's answer. Never resends. */
export async function sendAndWait(
  server: Pick<rpc.Server, "sendTransaction" | "getTransaction">,
  tx: Transaction,
  networkPassphrase: string,
  clock: Clock = systemClock,
): Promise<rpc.Api.GetSuccessfulTransactionResponse> {
  const sent = await submitOnce({ rpc: server, clock, signedXdr: tx.toXDR(), networkPassphrase });
  if (sent.state === "Failed")
    throw new Error(`The network rejected the transaction: ${sent.detail ?? sent.sendStatus}`);
  const result = await track({
    rpc: server,
    clock,
    hash: sent.hash,
    expiresAt: sent.expiresAt,
    firstSentAt: sent.firstSentAt,
    timeoutMs: 90_000,
  });
  if (result.state === "Unknown") throw new UnknownOutcomeError(sent.hash, result.detail);
  if (
    result.state === "Failed" ||
    result.result === undefined ||
    result.result.status !== rpc.Api.GetTransactionStatus.SUCCESS
  ) {
    throw new Error(`Transaction ${sent.hash} failed: ${result.detail}`);
  }
  return result.result;
}

/** Funds a fresh account through Friendbot, trying a few times because it rate-limits. */
export async function fund(
  server: Pick<rpc.Server, "requestAirdrop">,
  address: string,
  clock: Clock = systemClock,
  friendbotUrl?: string,
  attempts = 3,
): Promise<void> {
  let last = "no answer";
  for (let i = 0; i < attempts; i++) {
    try {
      await server.requestAirdrop(address, friendbotUrl);
      return;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
      await clock.sleep(2_000 * (i + 1));
    }
  }
  throw new FundingError(address, last);
}

async function classicTx(
  server: rpc.Server,
  source: Keypair,
  passphrase: string,
  ops: xdr.Operation[],
): Promise<void> {
  const account = await server.getAccount(source.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: passphrase,
  }).setTimeout(120);
  for (const op of ops) tx.addOperation(op);
  const built = tx.build();
  built.sign(source);
  await sendAndWait(server, built, passphrase);
}

async function sorobanTx(
  server: rpc.Server,
  source: Keypair,
  passphrase: string,
  op: xdr.Operation,
): Promise<rpc.Api.GetSuccessfulTransactionResponse> {
  const account = await server.getAccount(source.publicKey());
  const raw = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: passphrase })
    .addOperation(op)
    .setTimeout(120)
    .build();
  const sim = await server.simulateTransaction(raw);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`Simulation failed: ${sim.error}`);
  const prepared = rpc.assembleTransaction(raw, sim).build();
  prepared.sign(source);
  return sendAndWait(server, prepared, passphrase);
}

/** Deploys a token and an organization contract with `admin` as the only Admin. */
export async function deploy(
  server: rpc.Server,
  opts: TestnetOptions,
  issuer: Keypair,
  admin: Keypair,
): Promise<{ token: Addr; contract: Addr; asset: Asset }> {
  const passphrase = opts.networkPassphrase;
  const asset = new Asset("PROVISO", issuer.publicKey());
  await sorobanTx(server, issuer, passphrase, Operation.createStellarAssetContract({ asset }));
  const token = asset.contractId(passphrase);
  opts.log(`token PROVISO deployed at ${token}`);

  const wasm = readFileSync(opts.wasmPath);
  await sorobanTx(server, admin, passphrase, Operation.uploadContractWasm({ wasm }));
  const wasmHash = hash(wasm);
  opts.log(`contract code uploaded, hash ${Buffer.from(wasmHash).toString("hex")}`);

  const constructorArgs = [
    encode("address", admin.publicKey(), "admin"),
    encode("address", token, "token"),
    encode({ vec: { udt: "Tier" } }, [{ maxAmount: 2_000n, approvals: 2 }], "tiers"),
    encode("u64", 86_400n, "inspection_secs"),
    encode("u64", 86_400n, "contest_secs"),
  ];
  const salt = Keypair.random().rawPublicKey();
  const deployed = await sorobanTx(
    server,
    admin,
    passphrase,
    Operation.createCustomContract({
      address: new Address(admin.publicKey()),
      wasmHash,
      constructorArgs,
      salt,
    }),
  );
  if (deployed.returnValue === undefined)
    throw new Error("The deploy transaction returned no contract address.");
  const contract = Address.fromScVal(deployed.returnValue).toString();
  opts.log(`organization contract deployed at ${contract}`);
  return { token, contract, asset };
}

/** Runs the whole thing on testnet. Returns the final totals. */
export async function runOnTestnet(opts: TestnetOptions): Promise<Totals> {
  const server = new rpc.Server(opts.rpcUrl);
  const passphrase = opts.networkPassphrase;
  const names: RoleName[] = [
    "admin",
    "finance",
    "requester",
    "approver1",
    "approver2",
    "receiver",
    "seller",
    "arbiter",
  ];
  const keys = Object.fromEntries(names.map((n) => [n, Keypair.random()])) as Record<
    RoleName,
    Keypair
  >;
  const issuer = Keypair.random();

  opts.log("funding 9 fresh testnet accounts through Friendbot");
  for (const kp of [issuer, ...Object.values(keys)])
    await fund(server, kp.publicKey(), systemClock, opts.friendbotUrl);

  const { token, contract, asset } = await deploy(server, opts, issuer, keys.admin);

  // Finance and the seller hold the token; the issuer gives Finance 1,000 of the smallest unit.
  await classicTx(server, keys.finance, passphrase, [Operation.changeTrust({ asset })]);
  await classicTx(server, keys.seller, passphrase, [Operation.changeTrust({ asset })]);
  await classicTx(server, issuer, passphrase, [
    Operation.payment({ destination: keys.finance.publicKey(), asset, amount: "0.0001000" }),
  ]);
  opts.log("Finance holds 1,000 (smallest unit) of the token; the seller has a trustline");

  const client = createOrgClient({ rpc: server, networkPassphrase: passphrase, contract });
  const actors = Object.fromEntries(names.map((n) => [n, keys[n].publicKey()])) as Record<
    RoleName,
    Addr
  >;

  const ctx: LoopContext = {
    client,
    actors,
    clock: systemClock,
    deadlineSecs: opts.deadlineSecs,
    financeClose: opts.financeClose,
    log: opts.log,
    async execute(handle, signer) {
      const tx = TransactionBuilder.fromXDR(handle.xdr, passphrase);
      if ("innerTransaction" in tx) throw new Error("unexpected fee bump");
      tx.sign(keys[signer]);
      await sendAndWait(server, tx, passphrase);
      // The prediction came from simulation. The real values are reread from the contract
      // by `totals` after every step; the return value is only an id, which cannot change.
      return handle.simulated;
    },
    async sellerBalance() {
      const built = await buildAndSimulate({
        rpc: server,
        networkPassphrase: passphrase,
        contract: token,
        method: "balance",
        args: [encode("address", actors.seller, "id")],
        source: actors.seller,
      });
      if (built.simulated.rawReturnValue === undefined) throw new Error("balance returned nothing");
      return decode("i128", built.simulated.rawReturnValue, "balance") as bigint;
    },
  };
  opts.log(
    `contract ${contract}\nexplorer https://stellar.expert/explorer/testnet/contract/${contract}`,
  );
  return fullLoop(ctx);
}

/** The same loop on the mock, for `--mock` and for the tests. */
export function mockContext(
  overrides: Partial<LoopContext> = {},
): LoopContext & { mock: MockOrgClient } {
  const names: RoleName[] = [
    "admin",
    "finance",
    "requester",
    "approver1",
    "approver2",
    "receiver",
    "seller",
    "arbiter",
  ];
  const actors = Object.fromEntries(names.map((n) => [n, Keypair.random().publicKey()])) as Record<
    RoleName,
    Addr
  >;
  const mock = new MockOrgClient({
    admin: actors.admin,
    inspectionSecs: 86_400,
    contestSecs: 86_400,
  });
  mock.mint(actors.finance, 1_000n);
  const clock: Clock = {
    now: () => mock.clock.now(),
    sleep: async (ms) => mock.clock.advance(Math.ceil(ms / 1000)),
  };
  return {
    mock,
    client: mock,
    actors,
    clock,
    deadlineSecs: 150,
    log: () => undefined,
    execute: (handle) => mock.submit(handle),
    sellerBalance: async () => mock.balance(actors.seller),
    ...overrides,
  };
}

export async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const log = (line: string) => console.log(line);
  const financeClose = argv.includes("--finance-close");
  try {
    if (argv.includes("--mock")) {
      await fullLoop(mockContext({ log, financeClose }));
      return 0;
    }
    const network = env.STELLAR_NETWORK ?? "testnet";
    if (network !== "testnet") {
      log(`STELLAR_NETWORK is ${network}. This script runs on testnet only.`);
      return 2;
    }
    await runOnTestnet({
      rpcUrl: env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org",
      networkPassphrase: Networks.TESTNET,
      wasmPath: resolve(
        env.ORG_WASM ?? "../Proviso-contracts/target/wasm32v1-none/release/proviso_org.wasm",
      ),
      deadlineSecs: Number(env.FULL_LOOP_DEADLINE_SECS ?? 150),
      financeClose,
      log,
    });
    return 0;
  } catch (error) {
    if (error instanceof ProvisoError)
      log(`The contract refused: ${error.message} ${error.nextStep}`);
    else if (error instanceof Error) log(`${error.name}: ${error.message}`);
    else log(String(error));
    return error instanceof UnknownOutcomeError ? 3 : 1;
  }
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main(process.argv.slice(2), process.env).then((code) => {
    process.exitCode = code;
  });
}
