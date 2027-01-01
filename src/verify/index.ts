import { notImplemented } from "../not-implemented.ts";
import type { Address } from "../types.ts";

// LOCKED. Task: S-08. Design: FLOW.md section 6.

export interface ReserveCheck {
  genuineContract: boolean;
  knownToken: boolean;
  orderReservedForSeller: boolean;
  detailsMatchHash: boolean;
  payoutCanReceive: boolean;
}

export async function checkReserve(
  _contract: Address,
  _poId: bigint,
  _seller: Address,
): Promise<ReserveCheck> {
  return notImplemented("S-08");
}
