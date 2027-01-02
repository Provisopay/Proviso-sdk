import { errorFor } from "../errors/messages.ts";
import type { ERROR_CODES, OrgEvent } from "../generated/org.ts";
import type {
  Address,
  Budget,
  Delivery,
  OrgConfig,
  PurchaseOrder,
  Treasury,
  Withdrawal,
} from "../types.ts";

// LOCKED. Task: S-04. The mock's memory, clock and arithmetic.
//
// The mock keeps the same records as the contract, in the same units, and fails with
// the same numbered errors. Money is bigint and every sum is range-checked like the
// contract's checked i128 arithmetic, so an overflow is error 26 here too.

export const I128_MAX = (1n << 127n) - 1n;
export const I128_MIN = -(1n << 127n);
export const U64_MAX = (1n << 64n) - 1n;

export const MAX_LINES = 10;
export const MAX_TIERS = 3;
export const MAX_APPROVALS = 5;
export const DAY_SECS = 86_400;
export const MIN_WINDOW_SECS = DAY_SECS;
export const MAX_WINDOW_SECS = 30 * DAY_SECS;
export const MAX_DEADLINE_SECS = 365 * DAY_SECS;
export const EVENT_VERSION = 1;

/** Time the mock can move. Seconds, like the ledger. */
export interface MockClock {
  now(): number;
  set(unixSecs: number): void;
  advance(secs: number): void;
}

export function createClock(start: number): MockClock {
  let now = start;
  return {
    now: () => now,
    set(t) {
      if (!Number.isInteger(t) || t < 0)
        throw new RangeError("time must be a whole number of seconds");
      now = t;
    },
    advance(secs) {
      if (!Number.isInteger(secs) || secs < 0) throw new RangeError("advance takes whole seconds");
      now += secs;
    },
  };
}

/** The token as the mock sees it: balances and accounts that refuse the token. */
export interface MockToken {
  balances: Map<Address, bigint>;
  /** Accounts with no trustline or no authorization: a transfer to them fails. */
  cannotReceive: Set<Address>;
}

export interface MockState {
  contract: Address;
  config: OrgConfig;
  treasury: Treasury;
  adminCount: number;
  nextBudgetId: number;
  nextPoId: bigint;
  nextWithdrawalId: bigint;
  members: Map<Address, number>;
  budgets: Map<number, Budget>;
  orders: Map<bigint, PurchaseOrder>;
  /** Keyed by `${poId}:${number}`. */
  deliveries: Map<string, Delivery>;
  withdrawals: Map<bigint, Withdrawal>;
  token: MockToken;
  /** Every event the contract would have published, in order. */
  events: OrgEvent[];
}

/** Thrown when the token transfer inside a call fails. The whole call reverts. */
export class MockTransferError extends Error {
  readonly from: Address;
  readonly to: Address;
  constructor(from: Address, to: Address, reason: string) {
    super(`Token transfer from ${from} to ${to} failed: ${reason}`);
    this.name = "MockTransferError";
    this.from = from;
    this.to = to;
  }
}

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

/** Fails the call with the contract's numbered error. */
export function fail(code: ErrorCode): never {
  throw errorFor(code);
}

const OVERFLOW = 26 as ErrorCode;

function checked(value: bigint): bigint {
  if (value > I128_MAX || value < I128_MIN) fail(OVERFLOW);
  return value;
}

export const i128 = {
  add: (a: bigint, b: bigint): bigint => checked(a + b),
  sub: (a: bigint, b: bigint): bigint => checked(a - b),
  mul: (a: bigint, b: bigint): bigint => checked(a * b),
};

export const u64 = {
  add(a: bigint, b: bigint): bigint {
    const sum = a + b;
    if (sum > U64_MAX) fail(OVERFLOW);
    return sum;
  },
  sub(a: bigint, b: bigint): bigint {
    if (b > a) fail(OVERFLOW);
    return a - b;
  },
};

/** Seconds arithmetic with the contract's u64 overflow rule. */
/** Refuses a quantity the contract's u64 cannot hold. The real client refuses it at encode time. */
export function u64Input(value: bigint, what: string): bigint {
  if (typeof value !== "bigint" || value < 0n || value > U64_MAX) {
    throw new RangeError(
      `${what} must be a whole number between 0 and 2^64-1, got ${String(value)}.`,
    );
  }
  return value;
}

/** Refuses a time the contract's u64 cannot hold: not a whole, non-negative number of seconds. */
export function timeInput(value: number, what: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${what} must be a whole number of seconds, got ${String(value)}.`);
  }
  return value;
}

export function secsAdd(a: number, b: number): number {
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) fail(OVERFLOW);
  return sum;
}

export function deliveryKey(poId: bigint, number: number): string {
  return `${poId}:${number}`;
}

export function emit(state: MockState, event: OrgEvent): void {
  state.events.push(event);
}

export function balanceOf(state: MockState, of: Address): bigint {
  return state.token.balances.get(of) ?? 0n;
}

export function transfer(state: MockState, from: Address, to: Address, amount: bigint): void {
  if (amount < 0n) throw new MockTransferError(from, to, "negative amount");
  const have = balanceOf(state, from);
  if (have < amount) throw new MockTransferError(from, to, "insufficient balance");
  if (state.token.cannotReceive.has(to)) {
    throw new MockTransferError(from, to, "the account cannot receive the token");
  }
  state.token.balances.set(from, have - amount);
  state.token.balances.set(to, balanceOf(state, to) + amount);
}

export function transferOut(state: MockState, to: Address, amount: bigint): void {
  if (to === state.contract) fail(25 as ErrorCode);
  transfer(state, state.contract, to, amount);
}

export function transferIn(state: MockState, from: Address, amount: bigint): void {
  if (from === state.contract) fail(25 as ErrorCode);
  transfer(state, from, state.contract, amount);
}

export function memberRoles(state: MockState, member: Address): number {
  return state.members.get(member) ?? 0;
}

export function budgetOf(state: MockState, budgetId: number): Budget {
  return state.budgets.get(budgetId) ?? fail(40 as ErrorCode);
}

export function orderOf(state: MockState, poId: bigint): PurchaseOrder {
  return state.orders.get(poId) ?? fail(60 as ErrorCode);
}

export function deliveryOf(state: MockState, poId: bigint, number: number): Delivery {
  return state.deliveries.get(deliveryKey(poId, number)) ?? fail(80 as ErrorCode);
}

export function withdrawalOf(state: MockState, withdrawalId: bigint): Withdrawal {
  return state.withdrawals.get(withdrawalId) ?? fail(44 as ErrorCode);
}
