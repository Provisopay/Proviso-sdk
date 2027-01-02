import { ERROR_CODES } from "../generated/org.ts";
import {
  type Address,
  type Delivery,
  type DeliveryStatus,
  type Line,
  type PurchaseOrder,
  ROLES,
} from "../types.ts";
import { allAccepted, closeOrder, lastDelivery, requireStatus } from "./orders.ts";
import { checkNewArbiter, checkReceiver, requireParty, requireRole } from "./org.ts";
import {
  budgetOf,
  deliveryKey,
  EVENT_VERSION,
  emit,
  fail,
  i128,
  type MockClock,
  type MockState,
  orderOf,
  secsAdd,
  transferOut,
  u64,
  u64Input,
} from "./state.ts";

// LOCKED. Task: S-04 (issue #19). Deliveries, reviews, disputes and arbiter changes.
// Mirrors contracts/org/src/delivery and payment/mod.rs. Every item payment goes
// through one `payAccepted`, like the contract's `pay_accepted()`.

function openDelivery(state: MockState, po: PurchaseOrder, status: DeliveryStatus): Delivery {
  requireStatus(po, "Active");
  const delivery = lastDelivery(state, po) ?? fail(ERROR_CODES.DeliveryNotFound);
  if (delivery.status !== status) fail(ERROR_CODES.WrongDeliveryStatus);
  return delivery;
}

function fullyAccepted(delivery: Delivery): boolean {
  return delivery.claimed.every((claimed, i) => claimed === delivery.accepted[i]);
}

function closeIfComplete(state: MockState, poId: bigint): void {
  const po = orderOf(state, poId);
  if (po.status === "Active" && allAccepted(po)) closeOrder(state, po);
}

/**
 * Pays the increase in accepted quantities. Writes the order, delivery, budget and
 * treasury, then transfers. The only place item money moves.
 */
export function payAccepted(
  state: MockState,
  po: PurchaseOrder,
  delivery: Delivery,
  newAccepted: readonly bigint[],
): { amount: bigint; po: PurchaseOrder; delivery: Delivery } {
  const n = po.lines.length;
  if (newAccepted.length !== n || delivery.claimed.length !== n)
    fail(ERROR_CODES.InvalidQuantities);
  for (const value of newAccepted) u64Input(value, "accepted");
  let amount = 0n;
  const lines: Line[] = [];
  for (let i = 0; i < n; i++) {
    const line = po.lines[i] as Line;
    const old = delivery.accepted[i] ?? fail(ERROR_CODES.InvalidQuantities);
    const next = newAccepted[i] ?? fail(ERROR_CODES.InvalidQuantities);
    const claimed = delivery.claimed[i] ?? fail(ERROR_CODES.InvalidQuantities);
    if (next < old || next > claimed) fail(ERROR_CODES.InvalidQuantities);
    const increase = u64.sub(next, old);
    const accepted = u64.add(line.accepted, increase);
    if (accepted > line.quantity) fail(ERROR_CODES.InvalidQuantities);
    amount = i128.add(amount, i128.mul(increase, line.unitPrice));
    lines.push({ ...line, accepted });
  }
  const budget = budgetOf(state, po.budgetId);
  if (budget.reserved < amount) fail(ERROR_CODES.InsufficientBudget);
  const b = {
    ...budget,
    reserved: i128.sub(budget.reserved, amount),
    spent: i128.add(budget.spent, amount),
  };
  const custody = i128.sub(state.treasury.custody, amount);
  const paid = i128.add(po.paid, amount);
  if (paid > po.total) fail(ERROR_CODES.Overflow);
  const newPo: PurchaseOrder = { ...po, lines, paid };
  const newDelivery: Delivery = { ...delivery, accepted: [...newAccepted] };
  state.orders.set(po.id, newPo);
  state.deliveries.set(deliveryKey(po.id, delivery.number), newDelivery);
  state.budgets.set(b.id, b);
  state.treasury = { ...state.treasury, custody };
  if (amount > 0n) {
    transferOut(state, po.payout, amount);
    emit(state, {
      name: "payment_made",
      poId: po.id,
      budgetId: po.budgetId,
      number: delivery.number,
      to: po.payout,
      amount,
      reserved: b.reserved,
      spent: b.spent,
      version: EVENT_VERSION,
    });
  }
  return { amount, po: newPo, delivery: newDelivery };
}

export function submitDelivery(
  state: MockState,
  clock: MockClock,
  seller: Address,
  poId: bigint,
  claimed: readonly bigint[],
  evidenceHash: string,
): number {
  const po = orderOf(state, poId);
  requireParty(seller, po.seller);
  requireStatus(po, "Active");
  const now = clock.now();
  if (now >= po.deliveryDeadline) fail(ERROR_CODES.DeadlinePassed);
  const last = lastDelivery(state, po);
  if (last !== undefined) {
    switch (last.status) {
      case "Final":
        break;
      case "Contestable":
        state.deliveries.set(deliveryKey(poId, last.number), { ...last, status: "Final" });
        break;
      default:
        fail(ERROR_CODES.DeliveryUnresolved);
    }
  }
  if (claimed.length !== po.lines.length) fail(ERROR_CODES.InvalidQuantities);
  let any = false;
  const accepted: bigint[] = [];
  po.lines.forEach((line, i) => {
    const claim = u64Input(claimed[i] ?? fail(ERROR_CODES.InvalidQuantities), "claimed");
    const remaining = u64.sub(line.quantity, line.accepted);
    if (claim > remaining) fail(ERROR_CODES.InvalidQuantities);
    any ||= claim > 0n;
    accepted.push(0n);
  });
  if (!any) fail(ERROR_CODES.InvalidQuantities);
  const number = po.deliveryCount + 1;
  const inspectionEndsAt = secsAdd(now, po.inspectionSecs);
  state.deliveries.set(deliveryKey(poId, number), {
    poId,
    number,
    claimed: [...claimed],
    accepted,
    evidenceHash,
    reviewHash: null,
    inspectionEndsAt,
    contestEndsAt: null,
    status: "Submitted",
  });
  state.orders.set(poId, { ...po, deliveryCount: number });
  emit(state, {
    name: "delivery_submitted",
    poId,
    number,
    claimed: [...claimed],
    evidenceHash,
    version: EVENT_VERSION,
  });
  return number;
}

export function reviewDelivery(
  state: MockState,
  clock: MockClock,
  receiver: Address,
  poId: bigint,
  accepted: readonly bigint[],
  reviewHash: string,
): void {
  const po = orderOf(state, poId);
  requireParty(receiver, po.receiver);
  checkReceiver(state, po, receiver);
  let delivery = openDelivery(state, po, "Submitted");
  const all =
    accepted.length === delivery.claimed.length &&
    accepted.every((a, i) => a === delivery.claimed[i]);
  delivery = all
    ? { ...delivery, reviewHash, status: "Final", contestEndsAt: null }
    : {
        ...delivery,
        reviewHash,
        status: "Contestable",
        contestEndsAt: secsAdd(clock.now(), po.contestSecs),
      };
  const paid = payAccepted(state, po, delivery, accepted);
  emit(state, {
    name: "delivery_reviewed",
    poId,
    number: paid.delivery.number,
    accepted: [...accepted],
    version: EVENT_VERSION,
  });
  closeIfComplete(state, poId);
}

export function escalate(state: MockState, clock: MockClock, seller: Address, poId: bigint): void {
  const po = orderOf(state, poId);
  requireParty(seller, po.seller);
  requireStatus(po, "Active");
  const delivery = lastDelivery(state, po) ?? fail(ERROR_CODES.DeliveryNotFound);
  const now = clock.now();
  switch (delivery.status) {
    case "Submitted":
      if (now < delivery.inspectionEndsAt) fail(ERROR_CODES.InspectionStillOpen);
      break;
    case "Contestable": {
      const endsAt = delivery.contestEndsAt ?? fail(ERROR_CODES.WrongDeliveryStatus);
      if (now >= endsAt) fail(ERROR_CODES.ContestWindowClosed);
      break;
    }
    default:
      fail(ERROR_CODES.WrongDeliveryStatus);
  }
  state.deliveries.set(deliveryKey(poId, delivery.number), { ...delivery, status: "Escalated" });
  emit(state, {
    name: "delivery_escalated",
    poId,
    number: delivery.number,
    version: EVENT_VERSION,
  });
}

export function dropDispute(state: MockState, seller: Address, poId: bigint): void {
  const po = orderOf(state, poId);
  requireParty(seller, po.seller);
  requireStatus(po, "Active");
  const delivery = lastDelivery(state, po) ?? fail(ERROR_CODES.DeliveryNotFound);
  if (delivery.status !== "Escalated" && delivery.status !== "Contestable") {
    fail(ERROR_CODES.WrongDeliveryStatus);
  }
  state.deliveries.set(deliveryKey(poId, delivery.number), { ...delivery, status: "Final" });
  emit(state, { name: "dispute_dropped", poId, number: delivery.number, version: EVENT_VERSION });
}

export function resolve(
  state: MockState,
  arbiter: Address,
  poId: bigint,
  accepted: readonly bigint[],
  rulingHash: string,
): void {
  const po = orderOf(state, poId);
  requireParty(arbiter, po.arbiter);
  const delivery = {
    ...openDelivery(state, po, "Escalated"),
    status: "Final" as const,
    contestEndsAt: null,
    reviewHash: rulingHash,
  };
  const paid = payAccepted(state, po, delivery, accepted);
  emit(state, {
    name: "delivery_resolved",
    poId,
    number: paid.delivery.number,
    accepted: [...accepted],
    version: EVENT_VERSION,
  });
  closeIfComplete(state, poId);
}

export function raiseAcceptance(
  state: MockState,
  caller: Address,
  poId: bigint,
  accepted: readonly bigint[],
): void {
  requireRole(state, caller, ROLES.admin);
  const po = orderOf(state, poId);
  if (caller === po.requester) fail(ERROR_CODES.RoleConflict);
  const delivery = openDelivery(state, po, "Escalated");
  const before = delivery.accepted;
  if (accepted.length !== before.length) fail(ERROR_CODES.InvalidQuantities);
  if (!accepted.some((next, i) => next > (before[i] as bigint)))
    fail(ERROR_CODES.InvalidQuantities);
  const paid = payAccepted(state, po, delivery, accepted);
  if (fullyAccepted(paid.delivery)) {
    state.deliveries.set(deliveryKey(poId, delivery.number), { ...paid.delivery, status: "Final" });
  }
  emit(state, {
    name: "acceptance_raised",
    poId,
    number: delivery.number,
    accepted: [...accepted],
    version: EVENT_VERSION,
  });
  closeIfComplete(state, poId);
}

function requireOpen(po: PurchaseOrder): void {
  if (po.status !== "Pending" && po.status !== "Approved" && po.status !== "Active") {
    fail(ERROR_CODES.WrongPoStatus);
  }
}

export function proposeArbiter(
  state: MockState,
  caller: Address,
  poId: bigint,
  arbiter: Address,
): void {
  requireRole(state, caller, ROLES.admin);
  const po = orderOf(state, poId);
  requireOpen(po);
  checkNewArbiter(state, po.seller, arbiter);
  state.orders.set(poId, { ...po, pendingArbiter: arbiter });
  emit(state, { name: "arbiter_proposed", poId, arbiter, version: EVENT_VERSION });
}

export function acceptArbiter(
  state: MockState,
  seller: Address,
  poId: bigint,
  arbiter: Address,
): void {
  const po = orderOf(state, poId);
  requireParty(seller, po.seller);
  requireOpen(po);
  if (po.pendingArbiter !== arbiter) fail(ERROR_CODES.ArbiterMismatch);
  checkNewArbiter(state, po.seller, arbiter);
  state.orders.set(poId, { ...po, arbiter, pendingArbiter: null });
  emit(state, { name: "arbiter_replaced", poId, arbiter, version: EVENT_VERSION });
}
