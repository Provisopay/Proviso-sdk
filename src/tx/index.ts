import { notImplemented } from "../not-implemented.ts";

// LOCKED. Task: S-09. Design: FLOW.md section 11.

export type TxState =
  | "Building"
  | "Simulating"
  | "AwaitingSignature"
  | "Submitted"
  | "Confirmed"
  | "Failed"
  | "Cancelled"
  /** No answer in time. Look it up by hash. Never resend automatically. */
  | "Unknown";

export async function submit(_signedXdr: string): Promise<{ hash: string; state: TxState }> {
  return notImplemented("S-09");
}

export async function lookup(_hash: string): Promise<TxState> {
  return notImplemented("S-09");
}
