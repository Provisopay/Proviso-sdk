import { Asset, type rpc, StrKey, type xdr } from "@stellar/stellar-sdk";
import type { Address } from "../types.ts";

// LOCKED. Task: S-08. Design: FLOW.md section 6, last check. Scenario S12.
//
// A payment to the seller fails inside `review_delivery` if the payout account cannot
// receive the token. Finding that out before the seller acknowledges the order avoids a
// failed review. This reads the ledger directly, never the API.
//
// Amounts are `bigint` in the token's smallest unit, the same unit as trustline fields.

/** Trustline flag bits from the Stellar protocol. */
const AUTHORIZED_FLAG = 1;
const AUTHORIZED_TO_MAINTAIN_LIABILITIES_FLAG = 2;

export interface TokenId {
  /** Classic asset code, such as "USDC". */
  code: string;
  /** Issuer account, `G...`. */
  issuer: Address;
}

/** The ledger reads this check needs. `rpc.Server` from the Stellar SDK satisfies it. */
export interface PayoutReader {
  getAccountEntry(address: string): Promise<xdr.AccountEntry>;
  getTrustline(account: string, asset: Asset): Promise<xdr.TrustLineEntry>;
  getAssetBalance(address: string, asset: Asset): Promise<rpc.Api.BalanceResponse>;
}

export interface PayoutCheckInput {
  reader: PayoutReader;
  token: TokenId;
  payout: Address;
  /** The most the order can pay to this account: its total. */
  amount: bigint;
}

export type PayoutCheck =
  | { status: "ready"; room: bigint; note?: string }
  | { status: "invalid-address"; nextStep: string }
  | { status: "missing-account"; nextStep: string }
  | { status: "missing-trustline"; nextStep: string }
  | { status: "unauthorized"; nextStep: string }
  | { status: "limit-reached"; room: bigint; nextStep: string }
  | { status: "contract-unverified"; nextStep: string }
  | { status: "could-not-check"; nextStep: string };

const I128_MAX = (1n << 127n) - 1n;

function isNotFound(error: unknown, words: string): boolean {
  return error instanceof Error && error.message.includes(words);
}

function trustlineRoom(line: xdr.TrustLineEntry): bigint {
  // Room is what the account may still receive: limit minus balance minus what it has
  // already promised to buy in open offers.
  const buying = line.ext.type === "v1" ? line.ext.v1.liabilities.buying : 0n;
  const room = line.limit - line.balance - buying;
  return room < 0n ? 0n : room;
}

/**
 * Checks that the payout account can receive `amount` of the token. Never throws. A
 * lookup that fails is "could-not-check", never "ready".
 */
export async function checkPayout(input: PayoutCheckInput): Promise<PayoutCheck> {
  const { reader, token, payout, amount } = input;
  if (typeof amount !== "bigint" || amount < 0n) {
    return { status: "could-not-check", nextStep: "Amounts must be non-negative bigint values." };
  }
  if (!StrKey.isValidEd25519PublicKey(token.issuer)) {
    return { status: "could-not-check", nextStep: "The token issuer is not a valid account." };
  }
  if (typeof payout !== "string" || payout.length === 0) {
    return { status: "invalid-address", nextStep: "Enter the payout address, starting with G." };
  }
  if (StrKey.isValidContract(payout)) return checkContractPayout(input);
  if (!StrKey.isValidEd25519PublicKey(payout)) {
    return {
      status: "invalid-address",
      nextStep:
        "This is not a Stellar account address. Check it with the seller: it starts with G and has 56 characters.",
    };
  }
  if (payout === token.issuer) {
    // Sending an asset to its issuer burns it. The issuer needs no trustline.
    return {
      status: "ready",
      room: I128_MAX,
      note: "This is the token issuer's own account. Payments to it are burned, which is how Circle redeems USDC.",
    };
  }
  const asset = new Asset(token.code, token.issuer);
  try {
    await reader.getAccountEntry(payout);
  } catch (error) {
    if (isNotFound(error, "Account not found")) {
      return {
        status: "missing-account",
        nextStep:
          "The payout account does not exist on this network yet. The seller must fund it with XLM first, then add a trustline for the token.",
      };
    }
    return couldNotCheck();
  }
  let line: xdr.TrustLineEntry;
  try {
    line = await reader.getTrustline(payout, asset);
  } catch (error) {
    if (isNotFound(error, "not found")) {
      return {
        status: "missing-trustline",
        nextStep: `The payout account has no trustline for ${token.code}. The seller must add one in their wallet, then try again.`,
      };
    }
    return couldNotCheck();
  }
  const authorized = (line.flags & AUTHORIZED_FLAG) !== 0;
  if (!authorized) {
    const maintainOnly = (line.flags & AUTHORIZED_TO_MAINTAIN_LIABILITIES_FLAG) !== 0;
    return {
      status: "unauthorized",
      nextStep: maintainOnly
        ? `The ${token.code} issuer has limited this account: it can keep its balance but not receive more. The seller must contact the issuer.`
        : `The ${token.code} issuer has not authorized this account to hold the token. The seller must complete the issuer's checks.`,
    };
  }
  const room = trustlineRoom(line);
  if (amount > room) {
    return {
      status: "limit-reached",
      room,
      nextStep: `The account's ${token.code} trustline cannot take this much more. The seller must raise the trustline limit in their wallet or move some ${token.code} elsewhere.`,
    };
  }
  return { status: "ready", room };
}

/**
 * Contract addresses hold token balances inside the token contract, not as trustlines. A
 * balance entry appears on first receipt, so a missing one is normal. Only an existing,
 * authorized balance can be confirmed; anything else is reported as unverified so the
 * seller can decide.
 */
async function checkContractPayout(input: PayoutCheckInput): Promise<PayoutCheck> {
  const { reader, token, payout, amount } = input;
  const asset = new Asset(token.code, token.issuer);
  let response: rpc.Api.BalanceResponse;
  try {
    response = await reader.getAssetBalance(payout, asset);
  } catch {
    return couldNotCheck();
  }
  const entry = response.balanceEntry;
  if (entry === undefined) {
    return {
      status: "contract-unverified",
      nextStep: `The payout address is a contract with no ${token.code} balance yet. A balance is created on first payment unless the issuer requires authorization. Prefer a normal account address unless the seller knows this contract can receive ${token.code}.`,
    };
  }
  if (!entry.authorized) {
    return {
      status: "unauthorized",
      nextStep: `The ${token.code} issuer has not authorized this contract to hold the token.`,
    };
  }
  let balance: bigint;
  try {
    balance = BigInt(entry.amount);
  } catch {
    return couldNotCheck();
  }
  const room = I128_MAX - balance;
  if (amount > room) {
    return {
      status: "limit-reached",
      room,
      nextStep: "This contract's balance cannot grow by this much.",
    };
  }
  return {
    status: "ready",
    room,
    note: "The payout address is a contract. Payments go to its token balance; whoever controls the contract controls the money.",
  };
}

function couldNotCheck(): PayoutCheck {
  return {
    status: "could-not-check",
    nextStep:
      "The network did not answer. Try again in a moment. Do not acknowledge the order until the check passes.",
  };
}
