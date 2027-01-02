import { Keypair } from "@stellar/stellar-sdk";
import type { OrgClient, TxHandle } from "../../src/client.ts";
import { ProvisoError } from "../../src/errors/index.ts";
import { ERROR_CODES, ERROR_NAMES, type ErrorName } from "../../src/generated/org.ts";
import { MockOrgClient, MockTransferError } from "../../src/mock/index.ts";
import type { Address, LineInput, PoStatus, Role } from "../../src/types.ts";
import scenariosFile from "./scenarios.json" with { type: "json" };

// Replays scenarios/scenarios.json through the public client interface. Tasks: S-04
// (run on the mock) and S-12 (compare every step with the contract's trace).
//
// The runner only knows `OrgClient` plus one `execute` function that runs a built
// handle for real. For the mock that is `mock.submit`; for a real contract it would
// sign and send. Time moves through a clock the runner is given.

export const START = 1_767_225_600;
export const DAY = 86_400;
export const INSPECTION_SECS = 7 * DAY;
export const CONTEST_SECS = 7 * DAY;
export const APPROVAL_SECS = 7 * DAY;
export const DEADLINE_SECS = 30 * DAY;
export const MINTED = 1_000_000_000n;
export const HASH = "07".repeat(32);

export type ActorName =
  | "admin"
  | "finance"
  | "requester"
  | "approver1"
  | "approver2"
  | "receiver"
  | "seller"
  | "arbiter"
  | "seller_payout";

export interface Step {
  actor: ActorName;
  action: string;
  args: Record<string, unknown>;
  at?: { after?: string | string[]; before?: string };
  expectError?: ErrorName;
  transferFails?: boolean;
  note?: string;
}

export interface Scenario {
  id: string;
  title: string;
  steps: Step[];
  expect: { available: number; reserved: number; spent: number; orderStatus: PoStatus };
}

export interface ScenarioFile {
  start: {
    allocated: number;
    lines: { quantity: number; unitPrice: number }[];
    tiers: { maxAmount: number; approvals: number }[];
  };
  scenarios: Scenario[];
}

export const file = scenariosFile as ScenarioFile;

/** One line of the trace: what happened at one step. Same shape as scenarios/trace.json. */
export interface StepRecord {
  step: number;
  po: number;
  result: string;
  time: number;
  available: number;
  reserved: number;
  spent: number;
  orderStatus: PoStatus;
  delivery: { number: number; status: string } | null;
  sellerGain: number;
}

export interface Actors extends Record<ActorName, Address> {}

export function newActors(): Actors {
  const g = () => Keypair.random().publicKey();
  return {
    admin: g(),
    finance: g(),
    requester: g(),
    approver1: g(),
    approver2: g(),
    receiver: g(),
    seller: g(),
    arbiter: g(),
    seller_payout: g(),
  };
}

/** A mock in the scenario file's starting state: members, 1,000 deposited and allocated. */
export function startMock(actors: Actors = newActors()): {
  mock: MockOrgClient;
  actors: Actors;
  budgetId: number;
} {
  const start = file.start;
  const mock = new MockOrgClient({
    admin: actors.admin,
    tiers: start.tiers.map((t) => ({ maxAmount: BigInt(t.maxAmount), approvals: t.approvals })),
    inspectionSecs: INSPECTION_SECS,
    contestSecs: CONTEST_SECS,
    now: START,
  });
  const member = (address: Address, roles: Role[]) => ({ address, roles });
  const [budgetId] = mock.seed({
    balances: [
      { address: actors.finance, amount: MINTED },
      { address: actors.seller, amount: MINTED },
    ],
    members: [
      member(actors.finance, ["finance"]),
      member(actors.requester, ["requester"]),
      member(actors.approver1, ["approver"]),
      member(actors.approver2, ["approver"]),
      member(actors.receiver, ["receiver"]),
    ],
    deposits: [{ from: actors.finance, amount: BigInt(start.allocated) }],
    budgets: [{ by: actors.finance, allocate: BigInt(start.allocated) }],
  });
  if (budgetId === undefined) throw new Error("no budget");
  return { mock, actors, budgetId };
}

export interface Harness {
  client: OrgClient;
  actors: Actors;
  budgetId: number;
  now(): number;
  setTime(t: number): void;
  execute<T>(handle: TxHandle<T>): Promise<T>;
  balance(address: Address): Promise<bigint>;
  /** Make the payout account refuse the token, or accept it again. */
  setCanReceive(address: Address, can: boolean): Promise<void>;
  /** Everything that must not change when a call fails. */
  snapshot(): Promise<unknown>;
}

export function mockHarness(started = startMock()): Harness {
  const { mock, actors, budgetId } = started;
  return {
    client: mock,
    actors,
    budgetId,
    now: () => mock.clock.now(),
    setTime: (t) => mock.clock.set(t),
    execute: (h) => mock.submit(h),
    balance: async (a) => mock.balance(a),
    setCanReceive: async (a, can) => mock.setCanReceive(a, can),
    snapshot: async () => mock.snapshot(),
  };
}

function lines(value: unknown): LineInput[] {
  return (value as { quantity: number; unitPrice: number }[]).map((l) => ({
    quantity: BigInt(l.quantity),
    unitPrice: BigInt(l.unitPrice),
  }));
}

function quantities(value: unknown): bigint[] {
  return (value as number[]).map(BigInt);
}

const ROLE_BY_NAME: Record<string, Role> = {
  Admin: "admin",
  Finance: "finance",
  Requester: "requester",
  Approver: "approver",
  Receiver: "receiver",
};

/** The end of a window of the order's latest delivery, or the order's deadline. */
async function windowEnd(h: Harness, poId: bigint, name: string): Promise<number> {
  const po = await h.client.po(poId);
  if (name === "delivery_deadline") return po.deliveryDeadline;
  const delivery = await h.client.delivery(poId, po.deliveryCount);
  if (name === "inspection_window") return delivery.inspectionEndsAt;
  if (name === "contest_window") {
    if (delivery.contestEndsAt === null) throw new Error("contest window not set");
    return delivery.contestEndsAt;
  }
  throw new Error(`unknown window ${name}`);
}

async function applyAt(h: Harness, poId: bigint, at: NonNullable<Step["at"]>): Promise<void> {
  if (at.after !== undefined) {
    const names = typeof at.after === "string" ? [at.after] : at.after;
    const ends = await Promise.all(names.map((n) => windowEnd(h, poId, n)));
    const target = Math.max(...ends);
    if (target > h.now()) h.setTime(target);
  }
  if (at.before !== undefined) {
    if (at.before !== "delivery_deadline") throw new Error(`unknown before ${at.before}`);
    const po = await h.client.po(poId);
    if (h.now() >= po.deliveryDeadline)
      throw new Error("step expects the deadline not to have passed");
  }
}

/** Builds one step's call. Throws the contract's error if it fails in simulation. */
function build(
  h: Harness,
  who: Address,
  step: Step,
  defaultLines: LineInput[],
): Promise<TxHandle<unknown>> {
  const c = h.client;
  const a = step.args;
  const poId = BigInt((a.po as number | undefined) ?? 1);
  switch (step.action) {
    case "submit_po":
      return c.submitPo(who, {
        budgetId: h.budgetId,
        receiver: h.actors.receiver,
        seller: h.actors.seller,
        arbiter: h.actors.arbiter,
        lines: a.lines === undefined ? defaultLines : lines(a.lines),
        approvalExpiresAt: h.now() + APPROVAL_SECS,
        deliveryDeadline: h.now() + DEADLINE_SECS,
        metadataHash: HASH,
      });
    case "approve_po":
      return c.approvePo(who, poId);
    case "reject_po":
      return c.rejectPo(who, poId);
    case "cancel_po":
      return c.cancelPo(who, poId);
    case "acknowledge_po":
      return c.acknowledgePo(who, poId);
    case "decline_po":
      return c.declinePo(who, poId);
    case "extend_deadline":
      return c.extendDeadline(who, poId, h.now() + (a.deadlineDays as number) * DAY);
    case "set_payout":
      return c.setPayout(who, poId, h.actors[a.payout as ActorName]);
    case "close_po":
      return c.closePo(who, poId);
    case "seller_close":
      return c.sellerClose(who, poId);
    case "refund":
      return c.refund(who, poId, BigInt(a.amount as number));
    case "submit_delivery":
      return c.submitDelivery(who, poId, quantities(a.claimed), HASH);
    case "review_delivery":
      return c.reviewDelivery(who, poId, quantities(a.accepted), HASH);
    case "escalate":
      return c.escalate(who, poId);
    case "resolve":
      return c.resolve(who, poId, quantities(a.accepted), HASH);
    case "raise_acceptance":
      return c.raiseAcceptance(who, poId, quantities(a.accepted));
    case "drop_dispute":
      return c.dropDispute(who, poId);
    case "set_member":
      return c.setMember(
        who,
        h.actors[a.member as ActorName],
        (a.roles as string[]).map((r) => ROLE_BY_NAME[r] as Role),
      );
    default:
      throw new Error(`scenario action ${step.action} is not supported by the runner`);
  }
}

function errorName(error: unknown): string {
  if (error instanceof ProvisoError) return `error:${ERROR_NAMES[error.code] ?? error.code}`;
  if (error instanceof MockTransferError) return "transfer-failed";
  return `thrown:${error instanceof Error ? error.message : String(error)}`;
}

async function record(
  h: Harness,
  step: number,
  poId: bigint,
  result: string,
  sellerStart: bigint,
  payoutStart: bigint,
): Promise<StepRecord> {
  const budget = await h.client.budget(h.budgetId);
  const po = await h.client.po(poId);
  const delivery = po.deliveryCount > 0 ? await h.client.delivery(poId, po.deliveryCount) : null;
  const gain =
    (await h.balance(h.actors.seller)) -
    sellerStart +
    (await h.balance(h.actors.seller_payout)) -
    payoutStart;
  return {
    step,
    po: Number(poId),
    result,
    time: h.now() - START,
    available: Number(budget.available),
    reserved: Number(budget.reserved),
    spent: Number(budget.spent),
    orderStatus: po.status,
    delivery: delivery === null ? null : { number: delivery.number, status: delivery.status },
    sellerGain: Number(gain),
  };
}

export function scenario(id: string): Scenario {
  const found = file.scenarios.find((s) => s.id === id);
  if (found === undefined) throw new Error(`scenario ${id} not in scenarios.json`);
  return found;
}

export function ids(): string[] {
  return file.scenarios.map((s) => s.id);
}

/**
 * Runs one scenario and returns a record per step. Throws on the first step that does
 * not do what the file says, or when the final state differs from `expect`.
 */
export async function run(id: string, h: Harness = mockHarness()): Promise<StepRecord[]> {
  const s = scenario(id);
  const defaultLines = lines(file.start.lines);
  const sellerStart = await h.balance(h.actors.seller);
  const payoutStart = await h.balance(h.actors.seller_payout);
  const records: StepRecord[] = [];
  for (const [i, step] of s.steps.entries()) {
    const who = h.actors[step.actor];
    const poId = BigInt((step.args.po as number | undefined) ?? 1);
    const label = `${id} step ${i + 1} ${step.actor} ${step.action}`;
    if (step.at !== undefined) await applyAt(h, poId, step.at);

    if (step.transferFails === true) {
      const payout = (await h.client.po(poId)).payout;
      await h.setCanReceive(payout, false);
      const before = await h.snapshot();
      let outcome = "ok";
      try {
        await h.execute(await build(h, who, step, defaultLines));
      } catch (error) {
        outcome = errorName(error);
      }
      if (outcome !== "transfer-failed")
        throw new Error(`${label}: expected the transfer to fail, got ${outcome}`);
      if (JSON.stringify(await h.snapshot(), json) !== JSON.stringify(before, json)) {
        throw new Error(`${label}: a failed transfer changed state`);
      }
      await h.setCanReceive(payout, true);
      records.push(await record(h, i + 1, poId, "transfer-failed", sellerStart, payoutStart));
      continue;
    }

    if (step.expectError === undefined) {
      try {
        await h.execute(await build(h, who, step, defaultLines));
      } catch (error) {
        throw new Error(`${label}: expected success, got ${errorName(error)}`, { cause: error });
      }
      records.push(await record(h, i + 1, poId, "ok", sellerStart, payoutStart));
    } else {
      if (!Object.hasOwn(ERROR_CODES, step.expectError))
        throw new Error(`${label}: unknown error ${step.expectError}`);
      const before = await h.snapshot();
      let outcome = "ok";
      try {
        await h.execute(await build(h, who, step, defaultLines));
      } catch (error) {
        outcome = errorName(error);
      }
      if (outcome !== `error:${step.expectError}`)
        throw new Error(`${label}: expected ${step.expectError}, got ${outcome}`);
      if (JSON.stringify(await h.snapshot(), json) !== JSON.stringify(before, json)) {
        throw new Error(`${label}: a failed call changed state`);
      }
      records.push(await record(h, i + 1, poId, outcome, sellerStart, payoutStart));
    }
  }

  const budget = await h.client.budget(h.budgetId);
  const got = {
    available: Number(budget.available),
    reserved: Number(budget.reserved),
    spent: Number(budget.spent),
    orderStatus: (await h.client.po(1n)).status,
  };
  if (JSON.stringify(got) !== JSON.stringify(s.expect)) {
    throw new Error(`${id}: expected ${JSON.stringify(s.expect)}, got ${JSON.stringify(got)}`);
  }
  const gain =
    (await h.balance(h.actors.seller)) -
    sellerStart +
    (await h.balance(h.actors.seller_payout)) -
    payoutStart;
  if (gain !== BigInt(s.expect.spent))
    throw new Error(`${id}: seller gained ${gain}, budget spent ${s.expect.spent}`);
  return records;
}

/** JSON replacer that keeps bigint and Map/Set values comparable. */
export function json(_key: string, value: unknown): unknown {
  if (typeof value === "bigint") return `${value}n`;
  if (value instanceof Map)
    return Object.fromEntries([...value.entries()].map(([k, v]) => [String(k), v]));
  if (value instanceof Set) return [...value];
  return value;
}
