import type { xdr } from "@stellar/stellar-sdk";
import type { TxHandle } from "../client.ts";
import { errorFor } from "../errors/messages.ts";
import { ERROR_NAMES, FUNCTIONS, type OrgFunctionName } from "../generated/org.ts";
import {
  BuildInputError,
  type BuiltTx,
  buildAndSimulate,
  ContractSimulationError,
  type SimulationRpc,
} from "../tx/build.ts";
import type { Address, PoInput, Role, Tier } from "../types.ts";
import { CodecError, decode, encode } from "./codec.ts";
import { bitsFromRoles } from "./convert.ts";

// Task: S-02 (actions). Every state-changing call of the contract, built as an unsigned
// transaction from the spec tables: arguments are encoded in the spec's order, the call
// is simulated, and the predicted result is decoded with the spec. Nothing is signed or
// sent here. A contract error during simulation becomes a `ProvisoError` with the
// contract's number and plain-language text.

export interface ActionOptions {
  rpc: SimulationRpc;
  /** Always explicit, such as `Networks.TESTNET`. */
  networkPassphrase: string;
  contract: Address;
  /**
   * The account that signs calls which name no caller, such as `reconcile`. Every other
   * call is signed by the caller it names.
   */
  source?: Address;
  timeoutSecs?: number;
  fee?: string;
}

/** Builds and simulates one contract call by name, with arguments keyed by spec name. */
export async function buildCall<T>(
  options: ActionOptions,
  method: OrgFunctionName,
  args: Record<string, unknown>,
  source: Address,
): Promise<TxHandle<T>> {
  const spec = FUNCTIONS[method];
  const given = new Set(Object.keys(args));
  const encoded: xdr.ScVal[] = spec.inputs.map((input) => {
    if (!given.delete(input.key)) throw new BuildInputError(`${method}: ${input.key} is missing.`);
    try {
      return encode(input.type, args[input.key], `${method}.${input.key}`);
    } catch (error) {
      if (error instanceof CodecError) throw new BuildInputError(error.message);
      throw error;
    }
  });
  for (const extra of given) throw new BuildInputError(`${method}: ${extra} is not an argument.`);
  let built: BuiltTx;
  try {
    built = await buildAndSimulate({
      rpc: options.rpc,
      networkPassphrase: options.networkPassphrase,
      contract: options.contract,
      method,
      args: encoded,
      source,
      ...(options.timeoutSecs === undefined ? {} : { timeoutSecs: options.timeoutSecs }),
      ...(options.fee === undefined ? {} : { fee: options.fee }),
    });
  } catch (error) {
    if (error instanceof ContractSimulationError && error.code !== undefined) {
      const source = contractErrorSource(error.detail);
      if ((source !== undefined && source !== options.contract) || !(error.code in ERROR_NAMES)) {
        throw new ForeignContractError(error.code, source, error.detail);
      }
      throw errorFor(error.code);
    }
    throw error;
  }
  const raw = built.simulated.rawReturnValue;
  let simulated: unknown;
  if (spec.output === "void") {
    simulated = undefined;
  } else if (raw === undefined) {
    throw new BuildInputError(`${method}: the simulation returned no value.`);
  } else {
    simulated = decode(spec.output, raw, `${method} result`);
  }
  return { xdr: built.xdr, simulated: simulated as T };
}

function sourceFor(options: ActionOptions, method: string): Address {
  if (options.source === undefined) {
    throw new BuildInputError(`${method} names no caller, so the client needs a source account.`);
  }
  return options.source;
}

/**
 * Finds which contract raised the error in a simulation diagnostic. The host reports
 * "[Diagnostic Event] contract:C..., topics:[error, Error(Contract, #N)]" for the
 * contract that failed, which inside an org call may be the token contract.
 */
export function contractErrorSource(detail: string): Address | undefined {
  const match = /contract:(C[A-Z2-7]{55}), topics:\[error, Error\(Contract, #\d+\)\]/.exec(detail);
  return match?.[1];
}

/**
 * A contract the organization calls refused the action: almost always the token,
 * when the payout or deposit account cannot send or receive it. Its numbers are not
 * the org contract's, so they are never shown as org errors.
 */
export class ForeignContractError extends Error {
  readonly code: number;
  readonly contract: Address | undefined;
  readonly detail: string;
  readonly nextStep: string;
  constructor(code: number, contract: Address | undefined, detail: string) {
    super(
      contract === undefined
        ? `A contract the organization calls refused this action with error number ${code}. Nothing was sent.`
        : `The contract ${contract} refused this action with error number ${code}. Nothing was sent.`,
    );
    this.name = "ForeignContractError";
    this.code = code;
    this.contract = contract;
    this.detail = detail;
    this.nextStep =
      "If this is the token, the account paying or being paid usually lacks a trustline or the issuer's authorization. Check it with checkPayout, then try again.";
  }
}

export interface Actions {
  deposit(from: Address, amount: bigint): Promise<TxHandle<void>>;
  requestWithdrawal(caller: Address, to: Address, amount: bigint): Promise<TxHandle<bigint>>;
  approveWithdrawal(caller: Address, withdrawalId: bigint): Promise<TxHandle<void>>;
  reconcile(): Promise<TxHandle<bigint>>;
  createBudget(caller: Address, nameHash: string): Promise<TxHandle<number>>;
  allocate(caller: Address, budgetId: number, amount: bigint): Promise<TxHandle<void>>;
  deallocate(caller: Address, budgetId: number, amount: bigint): Promise<TxHandle<void>>;
  setBudgetActive(caller: Address, budgetId: number, active: boolean): Promise<TxHandle<void>>;
  setMember(caller: Address, member: Address, roles: Role[]): Promise<TxHandle<void>>;
  setConfig(
    caller: Address,
    tiers: Tier[],
    inspectionSecs: number,
    contestSecs: number,
  ): Promise<TxHandle<void>>;
  setFrozen(caller: Address, frozen: boolean): Promise<TxHandle<void>>;
  submitPo(caller: Address, input: PoInput): Promise<TxHandle<bigint>>;
  approvePo(caller: Address, poId: bigint): Promise<TxHandle<void>>;
  rejectPo(caller: Address, poId: bigint): Promise<TxHandle<void>>;
  cancelPo(caller: Address, poId: bigint): Promise<TxHandle<void>>;
  acknowledgePo(seller: Address, poId: bigint): Promise<TxHandle<void>>;
  declinePo(seller: Address, poId: bigint): Promise<TxHandle<void>>;
  extendDeadline(caller: Address, poId: bigint, deadline: number): Promise<TxHandle<void>>;
  setPayout(seller: Address, poId: bigint, payout: Address): Promise<TxHandle<void>>;
  closePo(caller: Address, poId: bigint): Promise<TxHandle<void>>;
  sellerClose(seller: Address, poId: bigint): Promise<TxHandle<void>>;
  refund(seller: Address, poId: bigint, amount: bigint): Promise<TxHandle<void>>;
  reassignReceiver(caller: Address, poId: bigint, receiver: Address): Promise<TxHandle<void>>;
  submitDelivery(
    seller: Address,
    poId: bigint,
    claimed: bigint[],
    evidenceHash: string,
  ): Promise<TxHandle<number>>;
  reviewDelivery(
    receiver: Address,
    poId: bigint,
    accepted: bigint[],
    reviewHash: string,
  ): Promise<TxHandle<void>>;
  escalate(seller: Address, poId: bigint): Promise<TxHandle<void>>;
  resolve(
    arbiter: Address,
    poId: bigint,
    accepted: bigint[],
    rulingHash: string,
  ): Promise<TxHandle<void>>;
  raiseAcceptance(caller: Address, poId: bigint, accepted: bigint[]): Promise<TxHandle<void>>;
  dropDispute(seller: Address, poId: bigint): Promise<TxHandle<void>>;
  proposeArbiter(caller: Address, poId: bigint, arbiter: Address): Promise<TxHandle<void>>;
  acceptArbiter(seller: Address, poId: bigint, arbiter: Address): Promise<TxHandle<void>>;
}

export function createActions(options: ActionOptions): Actions {
  const call = <T>(method: OrgFunctionName, args: Record<string, unknown>, source: Address) =>
    buildCall<T>(options, method, args, source);
  return {
    deposit: (from, amount) => call("deposit", { from, amount }, from),
    requestWithdrawal: (caller, to, amount) =>
      call("request_withdrawal", { caller, to, amount }, caller),
    approveWithdrawal: (caller, withdrawalId) =>
      call("approve_withdrawal", { caller, withdrawalId }, caller),
    reconcile: async () => call("reconcile", {}, sourceFor(options, "reconcile")),
    createBudget: (caller, nameHash) => call("create_budget", { caller, nameHash }, caller),
    allocate: (caller, budgetId, amount) => call("allocate", { caller, budgetId, amount }, caller),
    deallocate: (caller, budgetId, amount) =>
      call("deallocate", { caller, budgetId, amount }, caller),
    setBudgetActive: (caller, budgetId, active) =>
      call("set_budget_active", { caller, budgetId, active }, caller),
    setMember: (caller, member, roles) =>
      call("set_member", { caller, member, roles: bitsFromRoles(roles) }, caller),
    setConfig: (caller, tiers, inspectionSecs, contestSecs) =>
      call("set_config", { caller, tiers, inspectionSecs, contestSecs }, caller),
    setFrozen: (caller, frozen) => call("set_frozen", { caller, frozen }, caller),
    submitPo: (caller, input) => call("submit_po", { caller, input }, caller),
    approvePo: (caller, poId) => call("approve_po", { caller, poId }, caller),
    rejectPo: (caller, poId) => call("reject_po", { caller, poId }, caller),
    cancelPo: (caller, poId) => call("cancel_po", { caller, poId }, caller),
    acknowledgePo: (seller, poId) => call("acknowledge_po", { seller, poId }, seller),
    declinePo: (seller, poId) => call("decline_po", { seller, poId }, seller),
    extendDeadline: (caller, poId, deadline) =>
      call("extend_deadline", { caller, poId, deadline }, caller),
    setPayout: (seller, poId, payout) => call("set_payout", { seller, poId, payout }, seller),
    closePo: (caller, poId) => call("close_po", { caller, poId }, caller),
    sellerClose: (seller, poId) => call("seller_close", { seller, poId }, seller),
    refund: (seller, poId, amount) => call("refund", { seller, poId, amount }, seller),
    reassignReceiver: (caller, poId, receiver) =>
      call("reassign_receiver", { caller, poId, receiver }, caller),
    submitDelivery: (seller, poId, claimed, evidenceHash) =>
      call("submit_delivery", { seller, poId, claimed, evidenceHash }, seller),
    reviewDelivery: (receiver, poId, accepted, reviewHash) =>
      call("review_delivery", { receiver, poId, accepted, reviewHash }, receiver),
    escalate: (seller, poId) => call("escalate", { seller, poId }, seller),
    resolve: (arbiter, poId, accepted, rulingHash) =>
      call("resolve", { arbiter, poId, accepted, rulingHash }, arbiter),
    raiseAcceptance: (caller, poId, accepted) =>
      call("raise_acceptance", { caller, poId, accepted }, caller),
    dropDispute: (seller, poId) => call("drop_dispute", { seller, poId }, seller),
    proposeArbiter: (caller, poId, arbiter) =>
      call("propose_arbiter", { caller, poId, arbiter }, caller),
    acceptArbiter: (seller, poId, arbiter) =>
      call("accept_arbiter", { seller, poId, arbiter }, seller),
  };
}
