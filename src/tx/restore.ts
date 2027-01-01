import {
  type Account,
  BASE_FEE,
  Operation,
  rpc,
  SorobanDataBuilder,
  type Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import type { TxState } from "./index.ts";

// LOCKED. Task: S-10. Design: ARCHITECTURE.md section 6 (archived entries).
//
// Stellar archives contract data nobody has touched for a while. A simulation then
// answers with a "restore preamble" instead of a plain result. This module:
//   1. detects that from the simulation response,
//   2. asks the person first, with the cost, and builds nothing if they say no,
//   3. builds the unsigned restore transaction and hands it to the caller's signing and
//      confirmation functions (it never sends anything itself),
//   4. after a confirmed restore, simulates the original action again from scratch,
//   5. tries at most once. If the second simulation still needs a restore, it stops.
// An unknown restore result stops everything: the restore must never be repeated blind.

export interface RestoreEstimate {
  /** Resource fee in stroops the network asks for the restore. */
  resourceFee: bigint;
  /** Inclusion fee in stroops added on top. */
  inclusionFee: bigint;
  /** Number of ledger entries to restore, when the footprint says. */
  entries: number;
}

/** The RPC call this needs. `rpc.Server` from the Stellar SDK satisfies it. */
export interface RestoreRpc {
  getAccount(address: string): Promise<Account>;
}

export interface RestoreInput {
  rpc: RestoreRpc;
  networkPassphrase: string;
  /** The account that pays for the restore, `G...`. */
  source: string;
  /** Runs the original action's simulation. Called fresh each time, never cached. */
  simulate: () => Promise<rpc.Api.SimulateTransactionResponse>;
  /** Shows the cost and asks. `false` means stop without building anything. */
  askUser: (estimate: RestoreEstimate) => Promise<boolean>;
  /** Hands the unsigned restore transaction to the wallet. */
  sign: (unsignedXdr: string) => Promise<string>;
  /** Sends the signed restore and waits. Must return Unknown when unsure. */
  confirm: (
    signedXdr: string,
  ) => Promise<Extract<TxState, "Confirmed" | "Failed" | "Cancelled" | "Unknown">>;
  /** Seconds the restore transaction stays valid. Default 300. */
  timeoutSecs?: number;
  /** Inclusion fee in stroops. Default `BASE_FEE`. */
  fee?: string;
}

export type RestoreOutcome =
  | { outcome: "not-needed"; simulation: rpc.Api.SimulateTransactionResponse }
  | { outcome: "simulation-failed"; simulation: rpc.Api.SimulateTransactionErrorResponse }
  | { outcome: "declined"; estimate: RestoreEstimate }
  | { outcome: "cancelled"; estimate: RestoreEstimate }
  | { outcome: "restore-failed"; estimate: RestoreEstimate }
  | { outcome: "restore-unknown"; estimate: RestoreEstimate; restoreXdr: string }
  | {
      outcome: "restored";
      estimate: RestoreEstimate;
      simulation: rpc.Api.SimulateTransactionResponse;
    }
  | {
      outcome: "still-needs-restore";
      estimate: RestoreEstimate;
      simulation: rpc.Api.SimulateTransactionRestoreResponse;
    }
  | {
      outcome: "action-failed-after-restore";
      estimate: RestoreEstimate;
      simulation: rpc.Api.SimulateTransactionErrorResponse;
    };

/** True when the simulation says entries must be restored before the action can run. */
export function needsRestore(
  simulation: rpc.Api.SimulateTransactionResponse,
): simulation is rpc.Api.SimulateTransactionRestoreResponse {
  return rpc.Api.isSimulationRestore(simulation);
}

export function estimateRestore(
  simulation: rpc.Api.SimulateTransactionRestoreResponse,
  inclusionFee: string = BASE_FEE,
): RestoreEstimate {
  const data = simulation.restorePreamble.transactionData.build();
  const entries = data.resources.footprint.readWrite.length;
  return {
    resourceFee: BigInt(simulation.restorePreamble.minResourceFee),
    inclusionFee: BigInt(inclusionFee),
    entries,
  };
}

/** Builds the unsigned restore transaction. Called only after the person agreed. */
export function buildRestoreTx(
  account: Account,
  simulation: rpc.Api.SimulateTransactionRestoreResponse,
  networkPassphrase: string,
  opts: { fee?: string; timeoutSecs?: number } = {},
): Transaction {
  const preamble = simulation.restorePreamble;
  // The builder adds the data's resource fee to `fee`, so `fee` is the inclusion fee alone.
  // The resource fee is set to the amount the person was shown in `estimateRestore`.
  const sorobanData = new SorobanDataBuilder(preamble.transactionData.build())
    .setResourceFee(preamble.minResourceFee)
    .build();
  return new TransactionBuilder(account, { fee: opts.fee ?? BASE_FEE, networkPassphrase })
    .setSorobanData(sorobanData)
    .addOperation(Operation.restoreFootprint({}))
    .setTimeout(opts.timeoutSecs ?? 300)
    .build();
}

/**
 * Simulates the action; if archived entries block it, walks through one restore with
 * the person's consent and simulates the action again. Never sends anything itself and
 * never retries a restore.
 */
export async function restoreIfNeeded(input: RestoreInput): Promise<RestoreOutcome> {
  if (typeof input.networkPassphrase !== "string" || input.networkPassphrase.trim() === "") {
    throw new Error("networkPassphrase is required.");
  }
  const first = await input.simulate();
  if (rpc.Api.isSimulationError(first)) return { outcome: "simulation-failed", simulation: first };
  if (!needsRestore(first)) return { outcome: "not-needed", simulation: first };

  const estimate = estimateRestore(first, input.fee);
  const agreed = await input.askUser(estimate);
  if (agreed !== true) return { outcome: "declined", estimate };

  const account = await input.rpc.getAccount(input.source);
  const restoreTx = buildRestoreTx(account, first, input.networkPassphrase, {
    ...(input.fee === undefined ? {} : { fee: input.fee }),
    ...(input.timeoutSecs === undefined ? {} : { timeoutSecs: input.timeoutSecs }),
  });
  const unsignedXdr = restoreTx.toXDR();
  const signedXdr = await input.sign(unsignedXdr);
  const state = await input.confirm(signedXdr);
  switch (state) {
    case "Cancelled":
      return { outcome: "cancelled", estimate };
    case "Failed":
      return { outcome: "restore-failed", estimate };
    case "Unknown":
      return { outcome: "restore-unknown", estimate, restoreXdr: signedXdr };
    case "Confirmed":
      break;
    default:
      return { outcome: "restore-unknown", estimate, restoreXdr: signedXdr };
  }

  const second = await input.simulate();
  if (rpc.Api.isSimulationError(second)) {
    return { outcome: "action-failed-after-restore", estimate, simulation: second };
  }
  if (needsRestore(second)) return { outcome: "still-needs-restore", estimate, simulation: second };
  return { outcome: "restored", estimate, simulation: second };
}
