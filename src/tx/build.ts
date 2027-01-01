import {
  type Account,
  BASE_FEE,
  Contract,
  rpc,
  StrKey,
  scValToNative,
  type Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import type { Address } from "../types.ts";

// LOCKED. Task: S-09. Design: FLOW.md section 11, "Building" and "Simulating".
//
// Builds an unsigned contract call and asks the RPC server what it would do. The result
// is a prediction: the contract is reread after the real transaction confirms. No key is
// ever accepted here. Signing is the wallet's job.

/** The RPC calls this needs. `rpc.Server` from the Stellar SDK satisfies it. */
export interface SimulationRpc {
  getAccount(address: string): Promise<Account>;
  simulateTransaction(tx: Transaction): Promise<rpc.Api.SimulateTransactionResponse>;
}

export interface BuildInput {
  rpc: SimulationRpc;
  /** Always explicit, such as `Networks.TESTNET`. There is no default. */
  networkPassphrase: string;
  contract: Address;
  method: string;
  /** Already encoded arguments, in order. */
  args: xdr.ScVal[];
  /** The account that will sign, `G...`. Never a secret key. */
  source: Address;
  /** Seconds the unsigned transaction stays valid. Default 300. */
  timeoutSecs?: number;
  /** Inclusion fee in stroops, per operation. Default `BASE_FEE`. */
  fee?: string;
}

export interface Prediction {
  /** The decoded return value, or `undefined` when the function returns nothing. */
  returnValue: unknown;
  /** The raw return value, for callers that decode with a spec. */
  rawReturnValue: xdr.ScVal | undefined;
  /** Resource fee in stroops that the network will charge on top of the inclusion fee. */
  minResourceFee: bigint;
  latestLedger: number;
}

export interface BuiltTx {
  /** Unsigned transaction envelope, base64 XDR, ready for a wallet. */
  xdr: string;
  simulated: Prediction;
  networkPassphrase: string;
}

/** The contract refused the call during simulation. `code` is the contract's error number. */
export class ContractSimulationError extends Error {
  readonly code: number | undefined;
  readonly detail: string;
  constructor(detail: string, code: number | undefined) {
    super(
      code === undefined
        ? "The contract refused this action during simulation."
        : `The contract refused this action with error number ${code}.`,
    );
    this.name = "ContractSimulationError";
    this.code = code;
    this.detail = detail;
  }
}

/** The RPC server could not be reached, timed out, or answered with something unusable. */
export class RpcError extends Error {
  readonly cause: unknown;
  constructor(message: string, cause: unknown) {
    super(message);
    this.name = "RpcError";
    this.cause = cause;
  }
}

/** The source account is not on this network. */
export class AccountNotFoundError extends Error {
  constructor(account: string) {
    super(`Account ${account} does not exist on this network. Fund it first.`);
    this.name = "AccountNotFoundError";
  }
}

/** Archived entries must be restored before this action can run. See S-10. */
export class RestoreNeededError extends Error {
  readonly simulation: rpc.Api.SimulateTransactionRestoreResponse;
  constructor(simulation: rpc.Api.SimulateTransactionRestoreResponse) {
    super("Some of this order's data has been archived and must be restored first.");
    this.name = "RestoreNeededError";
    this.simulation = simulation;
  }
}

/** Bad input from the caller, found before any network call. */
export class BuildInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BuildInputError";
  }
}

const CONTRACT_ERROR = /Error\(Contract, #(\d+)\)/;

/** Pulls the contract's numbered error out of a simulation error message, if it has one. */
export function contractErrorCode(detail: string): number | undefined {
  const match = CONTRACT_ERROR.exec(detail);
  return match?.[1] === undefined ? undefined : Number(match[1]);
}

function checkInput(input: BuildInput): void {
  if (typeof input.networkPassphrase !== "string" || input.networkPassphrase.trim() === "") {
    throw new BuildInputError("networkPassphrase is required and must name the network.");
  }
  if (!StrKey.isValidContract(input.contract)) {
    throw new BuildInputError("contract must be a contract address starting with C.");
  }
  if (typeof input.source !== "string" || StrKey.isValidEd25519SecretSeed(input.source)) {
    throw new BuildInputError("source must be a public account address, never a secret key.");
  }
  if (!StrKey.isValidEd25519PublicKey(input.source)) {
    throw new BuildInputError("source must be a public account address starting with G.");
  }
  if (typeof input.method !== "string" || !/^[a-z][a-z0-9_]{0,31}$/.test(input.method)) {
    throw new BuildInputError("method must be a contract function name.");
  }
  if (!Array.isArray(input.args)) {
    throw new BuildInputError("args must be a list of encoded values.");
  }
  if (
    input.timeoutSecs !== undefined &&
    (!Number.isInteger(input.timeoutSecs) || input.timeoutSecs <= 0)
  ) {
    throw new BuildInputError("timeoutSecs must be a positive whole number.");
  }
}

function isAccountMissing(error: unknown): boolean {
  return error instanceof Error && /Account not found/.test(error.message);
}

/**
 * Builds the unsigned call, simulates it, and assembles the final unsigned transaction
 * with the simulated footprint and fee. Throws one of the error classes above; nothing
 * is returned when simulation fails.
 */
export async function buildAndSimulate(input: BuildInput): Promise<BuiltTx> {
  checkInput(input);
  let account: Account;
  try {
    account = await input.rpc.getAccount(input.source);
  } catch (error) {
    if (isAccountMissing(error)) throw new AccountNotFoundError(input.source);
    throw new RpcError("Could not read the account from the network.", error);
  }
  const contract = new Contract(input.contract);
  const unsimulated = new TransactionBuilder(account, {
    fee: input.fee ?? BASE_FEE,
    networkPassphrase: input.networkPassphrase,
  })
    .addOperation(contract.call(input.method, ...input.args))
    .setTimeout(input.timeoutSecs ?? 300)
    .build();

  let simulation: rpc.Api.SimulateTransactionResponse;
  try {
    simulation = await input.rpc.simulateTransaction(unsimulated);
  } catch (error) {
    throw new RpcError("The network did not answer the simulation request.", error);
  }
  if (rpc.Api.isSimulationError(simulation)) {
    throw new ContractSimulationError(simulation.error, contractErrorCode(simulation.error));
  }
  if (rpc.Api.isSimulationRestore(simulation)) {
    throw new RestoreNeededError(simulation);
  }
  if (!rpc.Api.isSimulationSuccess(simulation)) {
    throw new RpcError("The simulation answer had an unknown shape.", simulation);
  }
  let assembled: Transaction;
  try {
    // A call that returns nothing has no `result`; assembly still needs the (empty) auth list.
    const forAssembly = simulation.result
      ? simulation
      : { ...simulation, result: { auth: [], retval: xdr.ScVal.scvVoid() } };
    assembled = rpc.assembleTransaction(unsimulated, forAssembly).build();
  } catch (error) {
    throw new RpcError("The simulation answer could not be applied to the transaction.", error);
  }
  if (assembled.signatures.length !== 0) {
    throw new RpcError("The built transaction unexpectedly carried signatures.", assembled);
  }
  const rawReturnValue = simulation.result?.retval;
  return {
    xdr: assembled.toXDR(),
    networkPassphrase: input.networkPassphrase,
    simulated: {
      returnValue: rawReturnValue === undefined ? undefined : decode(rawReturnValue),
      rawReturnValue,
      minResourceFee: BigInt(simulation.minResourceFee),
      latestLedger: simulation.latestLedger,
    },
  };
}

function decode(value: xdr.ScVal): unknown {
  if (value.type === "scvVoid") return undefined;
  return scValToNative(value);
}
