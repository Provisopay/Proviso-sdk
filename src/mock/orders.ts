import { ERROR_CODES } from "../generated/org.ts";
import {
  type Address,
  type Budget,
  type Delivery,
  type LineInput,
  type PoInput,
  type PoStatus,
  type PurchaseOrder,
  ROLES,
  type Tier,
} from "../types.ts";
import {
  checkApprover,
  checkOutsideParties,
  checkReceiver,
  hasRole,
  liveApprovals,
  requireParty,
  requireRole,
} from "./org.ts";
import {
  budgetOf,
  deliveryKey,
  EVENT_VERSION,
  emit,
  fail,
  i128,
  MAX_DEADLINE_SECS,
  MAX_LINES,
  type MockClock,
  type MockState,
  orderOf,
  secsAdd,
  timeInput,
  transferIn,
  u64Input,
} from "./state.ts";

// LOCKED. Task: S-04 (issue #18). Orders from submission to closing, and refunds.
// Mirrors contracts/org/src/order and payment/refund.rs.

export function totalOf(lines: readonly LineInput[]): bigint {
  if (lines.length === 0 || lines.length > MAX_LINES) fail(ERROR_CODES.InvalidLines);
  let total = 0n;
  for (const line of lines) {
    u64Input(line.quantity, "quantity");
    if (line.quantity === 0n || line.unitPrice <= 0n) fail(ERROR_CODES.InvalidLines);
    total = i128.add(total, i128.mul(line.quantity, line.unitPrice));
  }
  return total;
}

export function approvalsFor(tiers: readonly Tier[], total: bigint): number {
  for (const tier of tiers) {
    if (total <= tier.maxAmount) return tier.approvals;
  }
  return fail(ERROR_CODES.AboveTopTier);
}

function validateTimes(now: number, approvalExpiresAt: number, deliveryDeadline: number): void {
  timeInput(approvalExpiresAt, "approvalExpiresAt");
  timeInput(deliveryDeadline, "deliveryDeadline");
  const latest = secsAdd(now, MAX_DEADLINE_SECS);
  if (
    approvalExpiresAt <= now ||
    deliveryDeadline <= approvalExpiresAt ||
    deliveryDeadline > latest
  ) {
    fail(ERROR_CODES.InvalidTime);
  }
}

export function requireStatus(po: PurchaseOrder, status: PoStatus): void {
  if (po.status !== status) fail(ERROR_CODES.WrongPoStatus);
}

export function lastDelivery(state: MockState, po: PurchaseOrder): Delivery | undefined {
  if (po.deliveryCount === 0) return undefined;
  const d = state.deliveries.get(deliveryKey(po.id, po.deliveryCount));
  return d ?? fail(ERROR_CODES.DeliveryNotFound);
}

export function isUnresolved(now: number, delivery: Delivery): boolean {
  switch (delivery.status) {
    case "Submitted":
    case "Escalated":
      return true;
    case "Contestable":
      return delivery.contestEndsAt === null ? true : now < delivery.contestEndsAt;
    case "Final":
      return false;
  }
}

export function allAccepted(po: PurchaseOrder): boolean {
  return po.lines.every((line) => line.accepted === line.quantity);
}

export function submit(
  state: MockState,
  clock: MockClock,
  caller: Address,
  input: PoInput,
): bigint {
  requireRole(state, caller, ROLES.requester);
  const config = state.config;
  if (config.frozen) fail(ERROR_CODES.Frozen);
  const budget = budgetOf(state, input.budgetId);
  if (!budget.active) fail(ERROR_CODES.BudgetInactive);
  const total = totalOf(input.lines);
  const approvalsNeeded = approvalsFor(config.tiers, total);
  validateTimes(clock.now(), input.approvalExpiresAt, input.deliveryDeadline);
  checkOutsideParties(state, input.seller, input.arbiter);
  requireRole(state, input.receiver, ROLES.receiver);
  if (input.receiver === caller) fail(ERROR_CODES.RoleConflict);
  const id = state.nextPoId;
  state.nextPoId = id + 1n;
  const po: PurchaseOrder = {
    id,
    budgetId: input.budgetId,
    requester: caller,
    receiver: input.receiver,
    seller: input.seller,
    payout: input.seller,
    arbiter: input.arbiter,
    pendingArbiter: null,
    lines: input.lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice, accepted: 0n })),
    total,
    paid: 0n,
    refunded: 0n,
    approvalsNeeded,
    approvals: [],
    approvalExpiresAt: input.approvalExpiresAt,
    deliveryDeadline: input.deliveryDeadline,
    inspectionSecs: config.inspectionSecs,
    contestSecs: config.contestSecs,
    metadataHash: input.metadataHash,
    status: "Pending",
    deliveryCount: 0,
  };
  state.orders.set(id, po);
  emit(state, {
    name: "po_submitted",
    poId: id,
    budgetId: input.budgetId,
    requester: caller,
    seller: input.seller,
    total,
    metadataHash: input.metadataHash,
    version: EVENT_VERSION,
  });
  return id;
}

export function approve(state: MockState, clock: MockClock, caller: Address, poId: bigint): void {
  const po = { ...orderOf(state, poId) };
  checkApprover(state, po, caller);
  if (state.config.frozen) fail(ERROR_CODES.Frozen);
  requireStatus(po, "Pending");
  if (clock.now() >= po.approvalExpiresAt) fail(ERROR_CODES.ApprovalExpired);
  if (po.approvals.includes(caller)) fail(ERROR_CODES.AlreadyApproved);
  po.approvals = [...po.approvals, caller];
  const live = liveApprovals(state, po);
  if (live < po.approvalsNeeded) {
    state.orders.set(poId, po);
    emit(state, { name: "po_approved", poId, approver: caller, version: EVENT_VERSION });
    return;
  }
  const budget = budgetOf(state, po.budgetId);
  if (!budget.active) fail(ERROR_CODES.BudgetInactive);
  if (budget.available < po.total) fail(ERROR_CODES.InsufficientBudget);
  const b: Budget = {
    ...budget,
    available: i128.sub(budget.available, po.total),
    reserved: i128.add(budget.reserved, po.total),
  };
  po.status = "Approved";
  state.orders.set(poId, po);
  state.budgets.set(b.id, b);
  emit(state, { name: "po_approved", poId, approver: caller, version: EVENT_VERSION });
  emit(state, {
    name: "po_reserved",
    poId,
    budgetId: po.budgetId,
    amount: po.total,
    available: b.available,
    reserved: b.reserved,
    version: EVENT_VERSION,
  });
}

export function reject(state: MockState, caller: Address, poId: bigint): void {
  const po = orderOf(state, poId);
  checkApprover(state, po, caller);
  requireStatus(po, "Pending");
  state.orders.set(poId, { ...po, status: "Rejected" });
  emit(state, { name: "po_rejected", poId, approver: caller, version: EVENT_VERSION });
}

/** Returns what goes back to the budget when the order leaves Approved or Active. */
export function releaseUnpaid(
  state: MockState,
  po: PurchaseOrder,
): { released: bigint; budget: Budget } {
  const budget = budgetOf(state, po.budgetId);
  const unpaid =
    po.status === "Approved" || po.status === "Active" ? i128.sub(po.total, po.paid) : 0n;
  if (unpaid < 0n || budget.reserved < unpaid) fail(ERROR_CODES.Overflow);
  return {
    released: unpaid,
    budget: {
      ...budget,
      reserved: i128.sub(budget.reserved, unpaid),
      available: i128.add(budget.available, unpaid),
    },
  };
}

function cancelInner(state: MockState, po: PurchaseOrder): void {
  if (po.status !== "Pending" && po.status !== "Approved") fail(ERROR_CODES.WrongPoStatus);
  const { released, budget } = releaseUnpaid(state, po);
  state.orders.set(po.id, { ...po, status: "Cancelled" });
  state.budgets.set(budget.id, budget);
  emit(state, {
    name: "po_cancelled",
    poId: po.id,
    budgetId: po.budgetId,
    released,
    available: budget.available,
    reserved: budget.reserved,
    version: EVENT_VERSION,
  });
}

export function cancel(state: MockState, caller: Address, poId: bigint): void {
  const po = orderOf(state, poId);
  const own = caller === po.requester && hasRole(state, caller, ROLES.requester);
  if (!own && !hasRole(state, caller, ROLES.finance)) fail(ERROR_CODES.NotAuthorized);
  cancelInner(state, po);
}

export function decline(state: MockState, seller: Address, poId: bigint): void {
  const po = orderOf(state, poId);
  requireParty(seller, po.seller);
  if (po.status !== "Approved") fail(ERROR_CODES.WrongPoStatus);
  cancelInner(state, po);
}

export function acknowledge(
  state: MockState,
  clock: MockClock,
  seller: Address,
  poId: bigint,
): void {
  const po = orderOf(state, poId);
  requireParty(seller, po.seller);
  requireStatus(po, "Approved");
  if (clock.now() >= po.deliveryDeadline) fail(ERROR_CODES.DeadlinePassed);
  checkOutsideParties(state, po.seller, po.arbiter);
  state.orders.set(poId, { ...po, status: "Active" });
  emit(state, { name: "po_acknowledged", poId, version: EVENT_VERSION });
}

export function extendDeadline(
  state: MockState,
  clock: MockClock,
  caller: Address,
  poId: bigint,
  deadline: number,
): void {
  requireRole(state, caller, ROLES.finance);
  const po = orderOf(state, poId);
  if (po.status !== "Approved" && po.status !== "Active") fail(ERROR_CODES.WrongPoStatus);
  timeInput(deadline, "deadline");
  const now = clock.now();
  const latest = secsAdd(now, MAX_DEADLINE_SECS);
  if (deadline <= po.deliveryDeadline || deadline <= now || deadline > latest)
    fail(ERROR_CODES.InvalidTime);
  state.orders.set(poId, { ...po, deliveryDeadline: deadline });
  emit(state, { name: "deadline_extended", poId, deadline, version: EVENT_VERSION });
}

function requireOpen(po: PurchaseOrder): void {
  if (po.status !== "Pending" && po.status !== "Approved" && po.status !== "Active") {
    fail(ERROR_CODES.WrongPoStatus);
  }
}

export function setPayout(state: MockState, seller: Address, poId: bigint, payout: Address): void {
  const po = orderOf(state, poId);
  requireParty(seller, po.seller);
  requireOpen(po);
  if (payout === state.contract) fail(ERROR_CODES.InvalidAddress);
  state.orders.set(poId, { ...po, payout });
  emit(state, { name: "payout_set", poId, payout, version: EVENT_VERSION });
}

export function reassignReceiver(
  state: MockState,
  caller: Address,
  poId: bigint,
  receiver: Address,
): void {
  requireRole(state, caller, ROLES.admin);
  const po = orderOf(state, poId);
  requireOpen(po);
  checkReceiver(state, po, receiver);
  state.orders.set(poId, { ...po, receiver });
  emit(state, { name: "receiver_reassigned", poId, receiver, version: EVENT_VERSION });
}

export function closeOrder(state: MockState, po: PurchaseOrder): void {
  const { released, budget } = releaseUnpaid(state, po);
  state.orders.set(po.id, { ...po, status: "Closed" });
  state.budgets.set(budget.id, budget);
  emit(state, {
    name: "po_closed",
    poId: po.id,
    budgetId: po.budgetId,
    released,
    available: budget.available,
    reserved: budget.reserved,
    version: EVENT_VERSION,
  });
}

function finalizeLast(state: MockState, po: PurchaseOrder, delivery: Delivery | undefined): void {
  if (delivery !== undefined && delivery.status !== "Final") {
    state.deliveries.set(deliveryKey(po.id, delivery.number), { ...delivery, status: "Final" });
  }
}

export function close(state: MockState, clock: MockClock, caller: Address, poId: bigint): void {
  requireRole(state, caller, ROLES.finance);
  const po = orderOf(state, poId);
  requireStatus(po, "Active");
  if (clock.now() < po.deliveryDeadline) fail(ERROR_CODES.DeadlineNotPassed);
  const delivery = lastDelivery(state, po);
  if (delivery !== undefined && isUnresolved(clock.now(), delivery))
    fail(ERROR_CODES.DeliveryUnresolved);
  finalizeLast(state, po, delivery);
  closeOrder(state, po);
}

export function sellerClose(state: MockState, seller: Address, poId: bigint): void {
  const po = orderOf(state, poId);
  requireParty(seller, po.seller);
  requireStatus(po, "Active");
  finalizeLast(state, po, lastDelivery(state, po));
  closeOrder(state, po);
}

export function refund(state: MockState, seller: Address, poId: bigint, amount: bigint): void {
  const po = orderOf(state, poId);
  requireParty(seller, po.seller);
  if (amount <= 0n) fail(ERROR_CODES.InvalidAmount);
  const refundable = i128.sub(po.paid, po.refunded);
  if (amount > refundable) fail(ERROR_CODES.RefundTooLarge);
  const budget = budgetOf(state, po.budgetId);
  const b: Budget = {
    ...budget,
    spent: i128.sub(budget.spent, amount),
    available: i128.add(budget.available, amount),
  };
  state.treasury = { ...state.treasury, custody: i128.add(state.treasury.custody, amount) };
  state.orders.set(poId, { ...po, refunded: i128.add(po.refunded, amount) });
  state.budgets.set(b.id, b);
  transferIn(state, seller, amount);
  emit(state, {
    name: "refunded",
    poId,
    budgetId: po.budgetId,
    amount,
    available: b.available,
    spent: b.spent,
    version: EVENT_VERSION,
  });
}
