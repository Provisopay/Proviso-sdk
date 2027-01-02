import { ArchivedEntryError } from "../client/views.ts";
import type { OrgClient } from "../client.ts";
import { ProvisoError } from "../errors/index.ts";
import { MetadataError, metadataHash, validateMetadata } from "../hash/index.ts";
import type { Address, OrderMetadata, PoStatus, PurchaseOrder } from "../types.ts";
import {
  type CodeHashReader,
  type CodeHashResult,
  checkCodeHash,
  type KnownRelease,
} from "./code-hash.ts";
import { checkPayout, type PayoutCheck, type PayoutReader } from "./payout.ts";
import { checkToken, type NetworkName, type TokenCheck } from "./token.ts";

// LOCKED. Task: S-08. Design: FLOW.md section 6. Requirement PO-6.
//
// The seller asks one question: is my money reserved? Five checks answer it, in the
// order the flow draws them, and each one reads the chain, never the API. A check that
// could not run is reported as failed with a reason: "could not check" is never "yes".
// Every check runs even after an earlier one fails, so the seller sees the whole list.

export interface ReserveCheck {
  genuineContract: boolean;
  knownToken: boolean;
  orderReservedForSeller: boolean;
  detailsMatchHash: boolean;
  payoutCanReceive: boolean;
}

/** One line of the report: what a check found and what to do about it. */
export interface CheckOutcome {
  ok: boolean;
  /** Short code a screen can switch on. */
  reason: string;
  /** What the seller can do, when the check failed. */
  nextStep?: string;
}

export interface ReserveReport extends ReserveCheck {
  /** True only when all five checks passed. The seller may acknowledge. */
  reserved: boolean;
  checks: {
    genuineContract: CheckOutcome & { result: CodeHashResult };
    knownToken: CheckOutcome & { result?: TokenCheck };
    orderReservedForSeller: CheckOutcome & { status?: PoStatus };
    detailsMatchHash: CheckOutcome & { expected?: string; actual?: string };
    payoutCanReceive: CheckOutcome & { result?: PayoutCheck };
  };
  /** The order as read from the chain, when it could be read. */
  order?: PurchaseOrder;
}

/** The ledger reads the five checks need. `rpc.Server` from the Stellar SDK satisfies it. */
export interface ReserveReader extends CodeHashReader, PayoutReader {}

export interface ReserveCheckInput {
  /** Views of the contract, from `createOrgClient` or the mock. */
  client: Pick<OrgClient, "config" | "po">;
  rpc: ReserveReader;
  network: NetworkName;
  contract: Address;
  poId: bigint;
  seller: Address;
  knownReleases: readonly KnownRelease[];
  /**
   * The order's private details as the buyer shared them, usually from the API.
   * Without them the hash cannot be checked, and that check fails.
   */
  metadata?: unknown;
}

/** Why a contract read failed, in the seller's words. */
function readFailure(what: "config" | "order", error: unknown): CheckOutcome {
  if (error instanceof ProvisoError) {
    return what === "order"
      ? failed(
          "no-such-order",
          "There is no order with this number on this contract. Check the link with the buyer.",
        )
      : failed("not-an-org-contract", `${error.message} ${error.nextStep}`);
  }
  if (error instanceof ArchivedEntryError) {
    return failed(
      "archived",
      `The ${what} entry has been archived on the ledger. Ask the buyer to restore it, then check again.`,
    );
  }
  return failed(what === "order" ? "could-not-read-order" : "could-not-read-config", RPC_DOWN);
}

const RPC_DOWN =
  "The network did not answer. Try again in a moment. Do not acknowledge the order until every check passes.";

function failed(reason: string, nextStep: string): CheckOutcome {
  return { ok: false, reason, nextStep };
}

function genuineOutcome(result: CodeHashResult): CheckOutcome {
  switch (result.status) {
    case "known":
      return { ok: true, reason: "known-release" };
    case "unknown":
      return failed(
        result.reason,
        "This contract is not a published Proviso release. Do not acknowledge the order. Ask the buyer which organization contract they meant, and report the link if it came from Proviso.",
      );
    case "could-not-check":
      return failed(
        result.reason,
        result.reason === "rpc-failed"
          ? RPC_DOWN
          : "This address is not a deployed contract. Check the link with the buyer.",
      );
  }
}

function tokenOutcome(result: TokenCheck): CheckOutcome {
  if (result.status === "known") return { ok: true, reason: "known-token" };
  return failed(
    result.reason,
    "The organization pays in a token that is not on the known list. Its symbol proves nothing. Do not acknowledge unless you know this token and who issues it.",
  );
}

function orderOutcome(po: PurchaseOrder, seller: Address): CheckOutcome & { status: PoStatus } {
  const status = po.status;
  if (po.seller !== seller) {
    return {
      ...failed(
        "different-seller",
        "This order names a different seller. Check the link with the buyer.",
      ),
      status,
    };
  }
  switch (status) {
    case "Approved":
      return { ok: true, reason: "reserved", status };
    case "Active":
      return { ok: true, reason: "already-acknowledged", status };
    case "Pending":
      return {
        ...failed(
          "not-approved",
          "The order is still waiting for approval. Nothing is reserved yet. Wait for the buyer's approvals.",
        ),
        status,
      };
    case "Rejected":
    case "Cancelled":
    case "Closed":
      return {
        ...failed(
          "order-ended",
          `The order is ${status.toLowerCase()}. Nothing is reserved for it.`,
        ),
        status,
      };
  }
}

async function detailsOutcome(
  po: PurchaseOrder,
  metadata: unknown,
): Promise<CheckOutcome & { expected?: string; actual?: string }> {
  if (metadata === undefined) {
    return failed(
      "no-details",
      "The order's private details were not provided, so they cannot be compared with the fingerprint on chain. Ask the buyer to share them.",
    );
  }
  let valid: OrderMetadata;
  try {
    valid = validateMetadata(metadata);
  } catch (error) {
    const detail = error instanceof MetadataError ? error.message : "not valid order details";
    return failed(
      "invalid-details",
      `The details are not in the expected form (${detail}). Ask the buyer to send them again.`,
    );
  }
  if (valid.lines.length !== po.lines.length) {
    return failed(
      "line-count-differs",
      `The details describe ${valid.lines.length} line(s) but the order on chain has ${po.lines.length}. They are not the same order.`,
    );
  }
  const actual = await metadataHash(valid);
  const expected = po.metadataHash.toLowerCase();
  if (actual !== expected) {
    return {
      ...failed(
        "hash-mismatch",
        "The details do not match the fingerprint the buyer put on chain. Someone changed them. Do not rely on them.",
      ),
      expected,
      actual,
    };
  }
  return { ok: true, reason: "hash-matches", expected, actual };
}

function payoutOutcome(result: PayoutCheck): CheckOutcome {
  if (result.status === "ready") return { ok: true, reason: "ready" };
  return failed(result.status, result.nextStep);
}

/**
 * Runs the seller's five checks against the chain. Never throws for a failed lookup:
 * that is a failed check with a reason.
 */
export async function checkReserve(input: ReserveCheckInput): Promise<ReserveReport> {
  const codeHash = await checkCodeHash({
    rpc: input.rpc,
    network: input.network,
    contract: input.contract,
    knownReleases: input.knownReleases,
  });
  const genuineContract = { ...genuineOutcome(codeHash), result: codeHash };

  let knownToken: ReserveReport["checks"]["knownToken"];
  let tokenAddress: Address | undefined;
  try {
    tokenAddress = (await input.client.config()).token;
    const result = checkToken(input.network, tokenAddress);
    knownToken = { ...tokenOutcome(result), result };
  } catch (error) {
    knownToken = readFailure("config", error);
  }

  let order: PurchaseOrder | undefined;
  let orderReservedForSeller: ReserveReport["checks"]["orderReservedForSeller"];
  try {
    order = await input.client.po(input.poId);
    orderReservedForSeller = orderOutcome(order, input.seller);
  } catch (error) {
    orderReservedForSeller = readFailure("order", error);
  }

  const detailsMatchHash =
    order === undefined
      ? failed(orderReservedForSeller.reason, orderReservedForSeller.nextStep ?? RPC_DOWN)
      : await detailsOutcome(order, input.metadata);

  let payoutCanReceive: ReserveReport["checks"]["payoutCanReceive"];
  if (order === undefined) {
    payoutCanReceive = failed(
      orderReservedForSeller.reason,
      orderReservedForSeller.nextStep ?? RPC_DOWN,
    );
  } else if (knownToken.result?.status !== "known") {
    payoutCanReceive = failed(
      "unknown-token",
      "The payout account cannot be checked for a token that is not on the known list.",
    );
  } else {
    const token = knownToken.result.token;
    const result = await checkPayout({
      reader: input.rpc,
      token: { code: token.code, issuer: token.issuer },
      payout: order.payout,
      amount: order.total,
    });
    payoutCanReceive = { ...payoutOutcome(result), result };
  }

  const checks = {
    genuineContract,
    knownToken,
    orderReservedForSeller,
    detailsMatchHash,
    payoutCanReceive,
  };
  const flags: ReserveCheck = {
    genuineContract: genuineContract.ok,
    knownToken: knownToken.ok,
    orderReservedForSeller: orderReservedForSeller.ok,
    detailsMatchHash: detailsMatchHash.ok,
    payoutCanReceive: payoutCanReceive.ok,
  };
  const reserved = Object.values(flags).every(Boolean);
  return order === undefined
    ? { ...flags, reserved, checks }
    : { ...flags, reserved, checks, order };
}

export type { CodeHashInput, CodeHashReader, CodeHashResult, KnownRelease } from "./code-hash.ts";
export { checkCodeHash, findRelease } from "./code-hash.ts";
export type { PayoutCheck, PayoutCheckInput, PayoutReader, TokenId } from "./payout.ts";
export { checkPayout } from "./payout.ts";
export type { KnownToken, NetworkName, TokenCheck } from "./token.ts";
export {
  assetContractAddress,
  checkToken,
  KNOWN_TOKENS,
  NETWORK_PASSPHRASES,
  UnknownNetworkError,
  USDC_ISSUERS,
} from "./token.ts";
