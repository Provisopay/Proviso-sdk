import type { MockState } from "../../src/mock/index.ts";

// The accounting rules from ARCHITECTURE.md section 5.4, checked on a mock snapshot.

export function checkInvariants(state: MockState): void {
  let sum = 0n;
  for (const b of state.budgets.values()) {
    if (b.allocated !== b.available + b.reserved + b.spent) {
      throw new Error(
        `budget ${b.id}: allocated ${b.allocated} != ${b.available} + ${b.reserved} + ${b.spent}`,
      );
    }
    if (b.available < 0n || b.reserved < 0n || b.spent < 0n)
      throw new Error(`budget ${b.id} went negative`);
    sum += b.available + b.reserved;
  }
  const t = state.treasury;
  if (t.custody !== t.unallocated + sum)
    throw new Error(`custody ${t.custody} != unallocated ${t.unallocated} + ${sum}`);
  if (t.unallocated < 0n) throw new Error("unallocated went negative");
  const balance = state.token.balances.get(state.contract) ?? 0n;
  if (balance < t.custody) throw new Error(`token balance ${balance} below custody ${t.custody}`);
  for (const po of state.orders.values()) {
    const accepted = po.lines.reduce((s, l) => s + l.accepted * l.unitPrice, 0n);
    if (accepted !== po.paid)
      throw new Error(`order ${po.id}: accepted value ${accepted} != paid ${po.paid}`);
    if (po.refunded > po.paid) throw new Error(`order ${po.id}: refunded more than paid`);
  }
}
