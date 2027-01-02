import { StrKey } from "@stellar/stellar-sdk";
import type { OrgClient } from "../client.ts";
import { BuildInputError, type SimulationRpc } from "../tx/build.ts";
import type { Address } from "../types.ts";
import { type ActionOptions, createActions } from "./actions.ts";
import { createViews, type ViewReader } from "./views.ts";

// Task: S-02. The real OrgClient: views read the ledger, actions build unsigned
// transactions. It implements the same interface as MockOrgClient, so screens and
// tests can use either.

/** The RPC calls the client needs. `rpc.Server` from the Stellar SDK satisfies it. */
export interface OrgRpc extends SimulationRpc, ViewReader {}

export interface OrgClientOptions extends Omit<ActionOptions, "rpc"> {
  rpc: OrgRpc;
}

export function createOrgClient(options: OrgClientOptions): OrgClient {
  if (!StrKey.isValidContract(options.contract)) {
    throw new BuildInputError("contract must be a contract address starting with C.");
  }
  if (typeof options.networkPassphrase !== "string" || options.networkPassphrase.trim() === "") {
    throw new BuildInputError("networkPassphrase is required and must name the network.");
  }
  const views = createViews(options.rpc, options.contract);
  const actions = createActions(options);
  return { ...views, ...actions };
}

export {
  type ActionOptions,
  type Actions,
  buildCall,
  contractErrorSource,
  ForeignContractError,
} from "./actions.ts";
export { CodecError, decode, encode } from "./codec.ts";
export { bitsFromRoles, rolesFromBits } from "./convert.ts";
export { ArchivedEntryError, type ViewReader, type Views } from "./views.ts";
export type { Address };
