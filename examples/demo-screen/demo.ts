import { MockOrgClient } from "../../src/mock/index.ts";
import type { Address, PoStatus } from "../../src/types.ts";

// Task: S-14. The demo's state and steps, with no DOM in it so tests can drive it.
// The purchase runs on the in-memory mock: no wallet, no network, no real money.

export interface Totals {
  available: bigint;
  reserved: bigint;
  spent: bigint;
  seller: bigint;
  orderStatus: PoStatus | "none";
}

export interface DemoStep {
  /** Who acts, in the product's words. */
  actor: string;
  /** What happens, one short sentence. */
  title: string;
  /** Why the totals move, or do not. */
  effect: string;
}

export const STEPS: readonly DemoStep[] = [
  {
    actor: "Requester",
    title: "Submits an order: 10 chairs at 50 each",
    effect: "Nothing moves yet. An order reserves money only once fully approved.",
  },
  {
    actor: "First approver",
    title: "Approves",
    effect: "One of two approvals. Still nothing reserved.",
  },
  {
    actor: "Second approver",
    title: "Approves",
    effect: "Final approval: 500 moves from available to reserved.",
  },
  {
    actor: "Seller",
    title: "Acknowledges the order",
    effect: "The seller has checked the reserve. The buyer can no longer cancel.",
  },
  {
    actor: "Seller",
    title: "Delivers 10 chairs",
    effect: "A delivery claim. Nothing is paid until the receiver accepts.",
  },
  {
    actor: "Receiver",
    title: "Accepts 8 of 10",
    effect: "400 moves from reserved to spent and is paid to the seller. 100 stays reserved.",
  },
  {
    actor: "Seller",
    title: "Closes the order, giving up the 2",
    effect: "The unpaid 100 returns to available. Final: 600, 0, 400.",
  },
];

const HASH = "07".repeat(32);
const START = 1_767_225_600;

function address(n: number): Address {
  // Fixed, well-formed test addresses so the demo is the same on every run.
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const body = Array.from({ length: 55 }, (_, i) => alphabet[(i * 7 + n * 13) % 32]).join("");
  return `G${body}`;
}

export interface Demo {
  readonly steps: readonly DemoStep[];
  /** Number of steps done so far, 0 to steps.length. */
  readonly index: number;
  readonly totals: Totals;
  /** Totals after each step done, oldest first. */
  readonly history: readonly Totals[];
  readonly done: boolean;
  /** Runs the next step. Returns the totals after it. */
  next(): Promise<Totals>;
  /** Starts over from allocate 1,000, at any point. */
  reset(): Promise<void>;
}

/** Text for a screen reader after a step. Plain words, no symbols. */
export function announcement(step: DemoStep | undefined, totals: Totals): string {
  const numbers = `Available ${totals.available}, reserved ${totals.reserved}, spent ${totals.spent}, seller received ${totals.seller}.`;
  if (step === undefined) return `Reset. ${numbers}`;
  return `${step.actor} ${step.title.charAt(0).toLowerCase()}${step.title.slice(1)}. ${numbers}`;
}

export async function createDemo(): Promise<Demo> {
  const actors = {
    admin: address(1),
    finance: address(2),
    requester: address(3),
    approver1: address(4),
    approver2: address(5),
    receiver: address(6),
    seller: address(7),
    arbiter: address(8),
  };
  let mock: MockOrgClient;
  let budgetId = 0;
  let poId = 0n;
  let index = 0;
  let history: Totals[] = [];

  async function totals(): Promise<Totals> {
    const b = await mock.budget(budgetId);
    const orderStatus = poId === 0n ? "none" : (await mock.po(poId)).status;
    return {
      available: b.available,
      reserved: b.reserved,
      spent: b.spent,
      seller: mock.balance(actors.seller),
      orderStatus,
    };
  }

  async function start(): Promise<void> {
    mock = new MockOrgClient({
      admin: actors.admin,
      now: START,
      inspectionSecs: 86_400,
      contestSecs: 86_400,
    });
    const [id] = mock.seed({
      balances: [{ address: actors.finance, amount: 1_000n }],
      members: [
        { address: actors.finance, roles: ["finance"] },
        { address: actors.requester, roles: ["requester"] },
        { address: actors.approver1, roles: ["approver"] },
        { address: actors.approver2, roles: ["approver"] },
        { address: actors.receiver, roles: ["receiver"] },
      ],
      deposits: [{ from: actors.finance, amount: 1_000n }],
      budgets: [{ by: actors.finance, allocate: 1_000n }],
    });
    budgetId = id as number;
    poId = 0n;
    index = 0;
    history = [];
  }

  const actions: (() => Promise<unknown>)[] = [
    async () => {
      poId = await mock.run(
        mock.submitPo(actors.requester, {
          budgetId,
          receiver: actors.receiver,
          seller: actors.seller,
          arbiter: actors.arbiter,
          lines: [{ quantity: 10n, unitPrice: 50n }],
          approvalExpiresAt: mock.clock.now() + 86_400,
          deliveryDeadline: mock.clock.now() + 30 * 86_400,
          metadataHash: HASH,
        }),
      );
    },
    () => mock.run(mock.approvePo(actors.approver1, poId)),
    () => mock.run(mock.approvePo(actors.approver2, poId)),
    () => mock.run(mock.acknowledgePo(actors.seller, poId)),
    () => mock.run(mock.submitDelivery(actors.seller, poId, [10n], HASH)),
    () => mock.run(mock.reviewDelivery(actors.receiver, poId, [8n], HASH)),
    () => mock.run(mock.sellerClose(actors.seller, poId)),
  ];

  await start();
  let current = await totals();

  return {
    steps: STEPS,
    get index() {
      return index;
    },
    get totals() {
      return current;
    },
    get history() {
      return history;
    },
    get done() {
      return index >= STEPS.length;
    },
    async next() {
      const action = actions[index];
      if (action === undefined) return current;
      await action();
      index += 1;
      current = await totals();
      history = [...history, current];
      return current;
    },
    async reset() {
      await start();
      current = await totals();
    },
  };
}
