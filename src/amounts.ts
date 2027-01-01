import { notImplemented } from "./not-implemented.ts";

// Task: S-03. Never use number for money.

/** "12.5" with 7 decimals becomes 125000000n. Must reject extra decimals, not round. */
export function parseAmount(_text: string, _decimals: number): bigint {
  return notImplemented("S-03");
}

export function formatAmount(_amount: bigint, _decimals: number): string {
  return notImplemented("S-03");
}
