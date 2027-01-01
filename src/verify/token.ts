import { Asset, Networks, StrKey } from "@stellar/stellar-sdk";
import type { Address } from "../types.ts";

// LOCKED. Task: S-08. Design: FLOW.md section 6, second check.
//
// A genuine org contract can still be configured with a worthless token that calls
// itself USDC. Only the contract address counts: the symbol is never trusted.
//
// Addresses below are the Stellar Asset Contract addresses derived from Circle's issuer
// accounts. The derivation is repeated in token.test.ts with the Stellar SDK, so a typo
// here fails the test.
//
// Official sources, read on 2027-01-01:
// - Mainnet issuer: https://developers.circle.com/stablecoins/usdc-contract-addresses
//   (Stellar row: USDC-GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN)
// - Testnet issuer: https://developers.circle.com/stablecoins/usdc-on-test-networks
//   (Stellar Testnet: GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5)

export type NetworkName = "mainnet" | "testnet";

export interface KnownToken {
  network: NetworkName;
  /** Stellar Asset Contract address, `C...`. */
  address: Address;
  symbol: string;
  /** Classic asset code, 1 to 12 characters. */
  code: string;
  /** Issuer account, `G...`. */
  issuer: Address;
  decimals: number;
  source: string;
}

export const NETWORK_PASSPHRASES: Readonly<Record<NetworkName, string>> = Object.freeze({
  mainnet: Networks.PUBLIC,
  testnet: Networks.TESTNET,
});

export const USDC_ISSUERS: Readonly<Record<NetworkName, Address>> = Object.freeze({
  mainnet: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
  testnet: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
});

export const KNOWN_TOKENS: readonly KnownToken[] = Object.freeze([
  {
    network: "mainnet",
    address: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
    symbol: "USDC",
    code: "USDC",
    issuer: USDC_ISSUERS.mainnet,
    decimals: 7,
    source: "https://developers.circle.com/stablecoins/usdc-contract-addresses",
  },
  {
    network: "testnet",
    address: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
    symbol: "USDC",
    code: "USDC",
    issuer: USDC_ISSUERS.testnet,
    decimals: 7,
    source: "https://developers.circle.com/stablecoins/usdc-on-test-networks",
  },
]);

/** Computes the Stellar Asset Contract address for a classic asset on a network. */
export function assetContractAddress(code: string, issuer: Address, network: NetworkName): Address {
  return new Asset(code, issuer).contractId(NETWORK_PASSPHRASES[network]);
}

export type TokenCheck =
  | { status: "known"; token: KnownToken }
  | { status: "unknown"; reason: "unlisted" | "invalid-address" };

export class UnknownNetworkError extends Error {
  constructor(network: string) {
    super(`Unknown network "${network}". Use "mainnet" or "testnet".`);
    this.name = "UnknownNetworkError";
  }
}

/**
 * Looks a token up by network and contract address only. Throws `UnknownNetworkError`
 * for a network name that is not in the list, so a typo cannot pass as "unknown token".
 */
export function checkToken(
  network: string,
  address: Address,
  tokens: readonly KnownToken[] = KNOWN_TOKENS,
): TokenCheck {
  if (!Object.hasOwn(NETWORK_PASSPHRASES, network)) throw new UnknownNetworkError(network);
  if (typeof address !== "string" || !StrKey.isValidContract(address)) {
    return { status: "unknown", reason: "invalid-address" };
  }
  const token = tokens.find((t) => t.network === network && t.address === address);
  return token === undefined
    ? { status: "unknown", reason: "unlisted" }
    : { status: "known", token };
}
