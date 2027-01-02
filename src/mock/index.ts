import { bitsFromRoles, rolesFromBits } from "../client/convert.ts";
import type { OrgClient, TxHandle } from "../client.ts";
import type { OrgEvent } from "../generated/org.ts";
import type {
  Address,
  Budget,
  Delivery,
  OrgConfig,
  PoInput,
  PurchaseOrder,
  Role,
  Tier,
  Treasury,
  Withdrawal,
} from "../types.ts";
import * as deliveries from "./deliveries.ts";
import * as orders from "./orders.ts";
import * as org from "./org.ts";
import {
  balanceOf,
  budgetOf,
  createClock,
  deliveryOf,
  type MockClock,
  type MockState,
  memberRoles,
  orderOf,
  withdrawalOf,
} from "./state.ts";
import * as treasury from "./treasury.ts";

// LOCKED. Task: S-04. MockOrgClient: the contract in memory, behind the same interface.
//
// Like the real client, an action only simulates: it runs the call on a copy of the
// state, throws the contract's error if it would fail, and returns a TxHandle whose
// `simulated` is the predicted result. Nothing changes until `submit(handle)` runs the
// call for real, at the time the clock then shows, and commits it as one unit. A
// transfer that fails inside a call reverts the whole call, as on the network.

export const MOCK_CONTRACT: Address = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOLZM";
export const MOCK_TOKEN: Address = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

export interface MockOptions {
  admin: Address;
  token?: Address;
  tiers?: Tier[];
  inspectionSecs?: number;
  contestSecs?: number;
  /** Unix seconds the clock starts at. Default 2027-01-01T00:00:00Z. */
  now?: number;
  contract?: Address;
}

export interface SeedInput {
  /** Members and their roles. */
  members?: { address: Address; roles: Role[] }[];
  /** Token balances to give accounts before anything else. */
  balances?: { address: Address; amount: bigint }[];
  /** Deposits made by Finance or anyone with a balance. */
  deposits?: { from: Address; amount: bigint }[];
  /** Budgets to create and fund. Returns their ids in order. */
  budgets?: { nameHash?: string; allocate?: bigint; by: Address }[];
}

type Pending = { method: string; run: (state: MockState) => unknown };

const DEFAULT_START = 1_767_225_600;

function clone<T>(value: T): T {
  return structuredClone(value);
}

export class MockOrgClient implements OrgClient {
  readonly contract: Address;
  readonly clock: MockClock;
  private state: MockState;
  private readonly pending = new Map<string, Pending>();
  private nextTx = 1;

  constructor(options: MockOptions) {
    this.contract = options.contract ?? MOCK_CONTRACT;
    this.clock = createClock(options.now ?? DEFAULT_START);
    this.state = {
      contract: this.contract,
      config: { token: "", tiers: [], inspectionSecs: 0, contestSecs: 0, frozen: false },
      treasury: { unallocated: 0n, custody: 0n },
      adminCount: 0,
      nextBudgetId: 1,
      nextPoId: 1n,
      nextWithdrawalId: 1n,
      members: new Map(),
      budgets: new Map(),
      orders: new Map(),
      deliveries: new Map(),
      withdrawals: new Map(),
      token: { balances: new Map(), cannotReceive: new Set() },
      events: [],
    };
    org.init(this.state, {
      admin: options.admin,
      token: options.token ?? MOCK_TOKEN,
      tiers: options.tiers ?? [{ maxAmount: 2_000n, approvals: 2 }],
      inspectionSecs: options.inspectionSecs ?? 7 * 86_400,
      contestSecs: options.contestSecs ?? 7 * 86_400,
    });
  }

  // Seeding and inspection, for tests.

  /** Puts the mock into any state, running each step as the named caller. */
  seed(input: SeedInput): number[] {
    for (const b of input.balances ?? []) this.mint(b.address, b.amount);
    const admin = [...this.state.members.entries()].find(([, r]) => (r & 1) !== 0)?.[0];
    if (admin === undefined) throw new Error("the mock has no Admin");
    for (const m of input.members ?? [])
      this.apply(() => org.setMember(this.state, admin, m.address, bitsFromRoles(m.roles)));
    for (const d of input.deposits ?? [])
      this.apply(() => treasury.deposit(this.state, d.from, d.amount));
    const ids: number[] = [];
    for (const b of input.budgets ?? []) {
      const id = this.apply(() =>
        treasury.createBudget(this.state, b.by, b.nameHash ?? "01".repeat(32)),
      );
      if (b.allocate !== undefined)
        this.apply(() => treasury.allocate(this.state, b.by, id, b.allocate as bigint));
      ids.push(id);
    }
    return ids;
  }

  /** Gives an account tokens out of thin air, as the issuer would. */
  mint(address: Address, amount: bigint): void {
    this.state.token.balances.set(address, balanceOf(this.state, address) + amount);
  }

  balance(address: Address): bigint {
    return balanceOf(this.state, address);
  }

  /** Makes transfers to this account fail, as a missing trustline would. */
  setCanReceive(address: Address, can: boolean): void {
    if (can) this.state.token.cannotReceive.delete(address);
    else this.state.token.cannotReceive.add(address);
  }

  /** A deep copy of everything, for assertions. Changing it changes nothing. */
  snapshot(): MockState {
    return clone(this.state);
  }

  /** Replaces the whole state. For tests that need a state no call can reach. */
  restore(state: MockState): void {
    this.state = clone(state);
  }

  get events(): readonly OrgEvent[] {
    return this.state.events;
  }

  /** Runs a call on the real state as one unit: nothing changes if it throws. */
  private apply<T>(run: () => T): T {
    const before = this.state;
    this.state = clone(before);
    try {
      return run();
    } catch (error) {
      this.state = before;
      throw error;
    }
  }

  /** Simulates a call, then hands back a handle that `submit` can run for real. */
  private action<T>(method: string, run: (state: MockState) => T): Promise<TxHandle<T>> {
    const trial = clone(this.state);
    let simulated: T;
    try {
      simulated = run(trial);
    } catch (error) {
      return Promise.reject(error);
    }
    const xdr = `mock-tx:${this.contract}:${this.nextTx++}:${method}`;
    this.pending.set(xdr, { method, run });
    return Promise.resolve({ xdr, simulated });
  }

  /**
   * Runs a built call for real, at the current clock time, and returns its result.
   * Throws the contract's error or `MockTransferError`; then nothing has changed.
   * A handle runs once.
   */
  async submit<T = unknown>(handle: TxHandle<T> | string): Promise<T> {
    const xdr = typeof handle === "string" ? handle : handle.xdr;
    const pending = this.pending.get(xdr);
    if (pending === undefined) throw new Error(`Unknown or already submitted transaction ${xdr}`);
    this.pending.delete(xdr);
    return this.apply(() => pending.run(this.state)) as T;
  }

  /** Builds and submits in one step, for tests that do not care about the handle. */
  async run<T>(build: Promise<TxHandle<T>>): Promise<T> {
    return this.submit(await build);
  }

  // Views

  async config(): Promise<OrgConfig> {
    return clone(this.state.config);
  }
  async treasury(): Promise<Treasury> {
    return clone(this.state.treasury);
  }
  async member(member: Address): Promise<Role[]> {
    return rolesFromBits(memberRoles(this.state, member));
  }
  async budget(budgetId: number): Promise<Budget> {
    return clone(budgetOf(this.state, budgetId));
  }
  async po(poId: bigint): Promise<PurchaseOrder> {
    return clone(orderOf(this.state, poId));
  }
  async delivery(poId: bigint, number: number): Promise<Delivery> {
    return clone(deliveryOf(this.state, poId, number));
  }
  async withdrawal(withdrawalId: bigint): Promise<Withdrawal> {
    return clone(withdrawalOf(this.state, withdrawalId));
  }

  // Actions

  deposit(from: Address, amount: bigint) {
    return this.action("deposit", (s) => treasury.deposit(s, from, amount));
  }
  requestWithdrawal(caller: Address, to: Address, amount: bigint) {
    return this.action("request_withdrawal", (s) =>
      treasury.requestWithdrawal(s, caller, to, amount),
    );
  }
  approveWithdrawal(caller: Address, withdrawalId: bigint) {
    return this.action("approve_withdrawal", (s) =>
      treasury.approveWithdrawal(s, caller, withdrawalId),
    );
  }
  reconcile() {
    return this.action("reconcile", (s) => treasury.reconcile(s));
  }
  createBudget(caller: Address, nameHash: string) {
    return this.action("create_budget", (s) => treasury.createBudget(s, caller, nameHash));
  }
  allocate(caller: Address, budgetId: number, amount: bigint) {
    return this.action("allocate", (s) => treasury.allocate(s, caller, budgetId, amount));
  }
  deallocate(caller: Address, budgetId: number, amount: bigint) {
    return this.action("deallocate", (s) => treasury.deallocate(s, caller, budgetId, amount));
  }
  setBudgetActive(caller: Address, budgetId: number, active: boolean) {
    return this.action("set_budget_active", (s) =>
      treasury.setBudgetActive(s, caller, budgetId, active),
    );
  }
  setMember(caller: Address, member: Address, roles: Role[]) {
    const bits = bitsFromRoles(roles);
    return this.action("set_member", (s) => org.setMember(s, caller, member, bits));
  }
  setConfig(caller: Address, tiers: Tier[], inspectionSecs: number, contestSecs: number) {
    return this.action("set_config", (s) =>
      org.setConfig(s, caller, tiers, inspectionSecs, contestSecs),
    );
  }
  setFrozen(caller: Address, frozen: boolean) {
    return this.action("set_frozen", (s) => org.setFrozen(s, caller, frozen));
  }
  submitPo(caller: Address, input: PoInput) {
    return this.action("submit_po", (s) => orders.submit(s, this.clock, caller, input));
  }
  approvePo(caller: Address, poId: bigint) {
    return this.action("approve_po", (s) => orders.approve(s, this.clock, caller, poId));
  }
  rejectPo(caller: Address, poId: bigint) {
    return this.action("reject_po", (s) => orders.reject(s, caller, poId));
  }
  cancelPo(caller: Address, poId: bigint) {
    return this.action("cancel_po", (s) => orders.cancel(s, caller, poId));
  }
  acknowledgePo(seller: Address, poId: bigint) {
    return this.action("acknowledge_po", (s) => orders.acknowledge(s, this.clock, seller, poId));
  }
  declinePo(seller: Address, poId: bigint) {
    return this.action("decline_po", (s) => orders.decline(s, seller, poId));
  }
  extendDeadline(caller: Address, poId: bigint, deadline: number) {
    return this.action("extend_deadline", (s) =>
      orders.extendDeadline(s, this.clock, caller, poId, deadline),
    );
  }
  setPayout(seller: Address, poId: bigint, payout: Address) {
    return this.action("set_payout", (s) => orders.setPayout(s, seller, poId, payout));
  }
  closePo(caller: Address, poId: bigint) {
    return this.action("close_po", (s) => orders.close(s, this.clock, caller, poId));
  }
  sellerClose(seller: Address, poId: bigint) {
    return this.action("seller_close", (s) => orders.sellerClose(s, seller, poId));
  }
  refund(seller: Address, poId: bigint, amount: bigint) {
    return this.action("refund", (s) => orders.refund(s, seller, poId, amount));
  }
  reassignReceiver(caller: Address, poId: bigint, receiver: Address) {
    return this.action("reassign_receiver", (s) =>
      orders.reassignReceiver(s, caller, poId, receiver),
    );
  }
  submitDelivery(seller: Address, poId: bigint, claimed: bigint[], evidenceHash: string) {
    return this.action("submit_delivery", (s) =>
      deliveries.submitDelivery(s, this.clock, seller, poId, claimed, evidenceHash),
    );
  }
  reviewDelivery(receiver: Address, poId: bigint, accepted: bigint[], reviewHash: string) {
    return this.action("review_delivery", (s) =>
      deliveries.reviewDelivery(s, this.clock, receiver, poId, accepted, reviewHash),
    );
  }
  escalate(seller: Address, poId: bigint) {
    return this.action("escalate", (s) => deliveries.escalate(s, this.clock, seller, poId));
  }
  resolve(arbiter: Address, poId: bigint, accepted: bigint[], rulingHash: string) {
    return this.action("resolve", (s) =>
      deliveries.resolve(s, arbiter, poId, accepted, rulingHash),
    );
  }
  raiseAcceptance(caller: Address, poId: bigint, accepted: bigint[]) {
    return this.action("raise_acceptance", (s) =>
      deliveries.raiseAcceptance(s, caller, poId, accepted),
    );
  }
  dropDispute(seller: Address, poId: bigint) {
    return this.action("drop_dispute", (s) => deliveries.dropDispute(s, seller, poId));
  }
  proposeArbiter(caller: Address, poId: bigint, arbiter: Address) {
    return this.action("propose_arbiter", (s) =>
      deliveries.proposeArbiter(s, caller, poId, arbiter),
    );
  }
  acceptArbiter(seller: Address, poId: bigint, arbiter: Address) {
    return this.action("accept_arbiter", (s) => deliveries.acceptArbiter(s, seller, poId, arbiter));
  }
}

export { type MockClock, type MockState, MockTransferError } from "./state.ts";
