import { ERROR_CODES } from "../generated/org.ts";
import { type Address, type Budget, ROLES } from "../types.ts";
import { requireRole } from "./org.ts";
import {
  balanceOf,
  budgetOf,
  EVENT_VERSION,
  emit,
  fail,
  i128,
  type MockState,
  transferIn,
  transferOut,
  withdrawalOf,
} from "./state.ts";

// LOCKED. Task: S-04 (issue #16). Deposit, reconcile, withdrawals and budgets. Mirrors
// contracts/org/src/treasury and budget. Every write keeps
//   allocated = available + reserved + spent
//   custody = unallocated + sum(available + reserved)
// true, which test/scenarios/invariants.ts checks after every scenario step.

export function deposit(state: MockState, from: Address, amount: bigint): void {
  if (state.config.frozen) fail(ERROR_CODES.Frozen);
  if (amount <= 0n) fail(ERROR_CODES.InvalidAmount);
  if (from === state.contract) fail(ERROR_CODES.InvalidAddress);
  const t = state.treasury;
  state.treasury = {
    unallocated: i128.add(t.unallocated, amount),
    custody: i128.add(t.custody, amount),
  };
  transferIn(state, from, amount);
  emit(state, {
    name: "deposited",
    from,
    amount,
    unallocated: state.treasury.unallocated,
    version: EVENT_VERSION,
  });
}

export function reconcile(state: MockState): bigint {
  const balance = balanceOf(state, state.contract);
  const surplus = i128.sub(balance, state.treasury.custody);
  if (surplus <= 0n) return 0n;
  state.treasury = {
    unallocated: i128.add(state.treasury.unallocated, surplus),
    custody: balance,
  };
  emit(state, {
    name: "reconciled",
    surplus,
    unallocated: state.treasury.unallocated,
    version: EVENT_VERSION,
  });
  return surplus;
}

export function requestWithdrawal(
  state: MockState,
  caller: Address,
  to: Address,
  amount: bigint,
): bigint {
  requireRole(state, caller, ROLES.finance);
  if (amount <= 0n) fail(ERROR_CODES.InvalidAmount);
  if (to === state.contract) fail(ERROR_CODES.InvalidAddress);
  const id = state.nextWithdrawalId;
  state.nextWithdrawalId = id + 1n;
  state.withdrawals.set(id, { id, to, amount, requestedBy: caller, done: false });
  emit(state, {
    name: "withdrawal_requested",
    withdrawalId: id,
    to,
    amount,
    version: EVENT_VERSION,
  });
  return id;
}

export function approveWithdrawal(state: MockState, caller: Address, withdrawalId: bigint): void {
  requireRole(state, caller, ROLES.admin);
  const w = withdrawalOf(state, withdrawalId);
  if (w.requestedBy === caller) fail(ERROR_CODES.RoleConflict);
  if (w.done) fail(ERROR_CODES.WithdrawalDone);
  const t = state.treasury;
  if (t.unallocated < w.amount) fail(ERROR_CODES.InsufficientUnallocated);
  state.treasury = {
    unallocated: i128.sub(t.unallocated, w.amount),
    custody: i128.sub(t.custody, w.amount),
  };
  state.withdrawals.set(withdrawalId, { ...w, done: true });
  transferOut(state, w.to, w.amount);
  emit(state, {
    name: "withdrawn",
    withdrawalId,
    to: w.to,
    amount: w.amount,
    unallocated: state.treasury.unallocated,
    version: EVENT_VERSION,
  });
}

function emitChanged(state: MockState, b: Budget): void {
  emit(state, {
    name: "budget_changed",
    budgetId: b.id,
    allocated: b.allocated,
    available: b.available,
    reserved: b.reserved,
    spent: b.spent,
    active: b.active,
    version: EVENT_VERSION,
  });
}

export function createBudget(state: MockState, caller: Address, nameHash: string): number {
  requireRole(state, caller, ROLES.finance);
  const id = state.nextBudgetId;
  state.nextBudgetId = id + 1;
  state.budgets.set(id, {
    id,
    nameHash,
    allocated: 0n,
    available: 0n,
    reserved: 0n,
    spent: 0n,
    active: true,
  });
  emit(state, { name: "budget_created", budgetId: id, nameHash, version: EVENT_VERSION });
  return id;
}

export function setBudgetActive(
  state: MockState,
  caller: Address,
  budgetId: number,
  active: boolean,
): void {
  requireRole(state, caller, ROLES.finance);
  const b = { ...budgetOf(state, budgetId), active };
  state.budgets.set(budgetId, b);
  emitChanged(state, b);
}

export function allocate(
  state: MockState,
  caller: Address,
  budgetId: number,
  amount: bigint,
): void {
  requireRole(state, caller, ROLES.finance);
  if (state.config.frozen) fail(ERROR_CODES.Frozen);
  if (amount <= 0n) fail(ERROR_CODES.InvalidAmount);
  const budget = budgetOf(state, budgetId);
  const t = state.treasury;
  if (t.unallocated < amount) fail(ERROR_CODES.InsufficientUnallocated);
  state.treasury = { ...t, unallocated: i128.sub(t.unallocated, amount) };
  const b = {
    ...budget,
    allocated: i128.add(budget.allocated, amount),
    available: i128.add(budget.available, amount),
  };
  state.budgets.set(budgetId, b);
  emitChanged(state, b);
}

export function deallocate(
  state: MockState,
  caller: Address,
  budgetId: number,
  amount: bigint,
): void {
  requireRole(state, caller, ROLES.finance);
  if (amount <= 0n) fail(ERROR_CODES.InvalidAmount);
  const budget = budgetOf(state, budgetId);
  const t = state.treasury;
  if (budget.available < amount) fail(ERROR_CODES.InsufficientBudget);
  const b = {
    ...budget,
    available: i128.sub(budget.available, amount),
    allocated: i128.sub(budget.allocated, amount),
  };
  state.treasury = { ...t, unallocated: i128.add(t.unallocated, amount) };
  state.budgets.set(budgetId, b);
  emitChanged(state, b);
}
