import { StrKey, type xdr } from "@stellar/stellar-sdk";
import type { Address, Hash } from "../types.ts";

// LOCKED. Task: S-08. Design: FLOW.md section 6, first check.
//
// A seller must not trust a contract because our API says it is ours. This reads the
// contract's code hash from the ledger and compares it with the published release list.
// "Could not check" is never "known": a failed lookup blocks acknowledgement.

export type NetworkName = "mainnet" | "testnet" | "local";

/** One published release of the org contract. Hashes are SHA-256 of the Wasm file. */
export interface KnownRelease {
  network: NetworkName;
  /** 64 hex characters, either case. */
  hash: string;
  /** Release name, such as "org-1.0.0". */
  release: string;
}

export type CodeHashResult =
  | { status: "known"; hash: Hash; release: string }
  | {
      status: "unknown";
      reason: "unlisted" | "stellar-asset-contract" | "external-reference";
      hash?: Hash;
    }
  | { status: "could-not-check"; reason: "invalid-contract-id" | "no-contract" | "rpc-failed" };

/** The one RPC call this check needs. `rpc.Server` from the Stellar SDK satisfies it. */
export interface CodeHashReader {
  getContractInstance(contractId: string): Promise<xdr.ScContractInstance>;
}

export interface CodeHashInput {
  rpc: CodeHashReader;
  network: NetworkName;
  contract: Address;
  knownReleases: readonly KnownRelease[];
}

const HEX_64 = /^[0-9a-fA-F]{64}$/;

function bytesToHex(bytes: Uint8Array): Hash {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Finds the release for a hash on one network. Case does not matter; the network does. */
export function findRelease(
  network: NetworkName,
  hash: string,
  knownReleases: readonly KnownRelease[],
): KnownRelease | undefined {
  const wanted = hash.toLowerCase();
  return knownReleases.find(
    (r) => r.network === network && HEX_64.test(r.hash) && r.hash.toLowerCase() === wanted,
  );
}

function isNotFound(error: unknown): boolean {
  if (typeof error === "object" && error !== null && "code" in error) {
    return (error as { code: unknown }).code === 404;
  }
  return false;
}

/**
 * Reads the contract's code hash from the ledger and checks it against the release list.
 * Never throws: every failure is a `could-not-check` result, which callers must treat as
 * not genuine.
 */
export async function checkCodeHash(input: CodeHashInput): Promise<CodeHashResult> {
  if (!StrKey.isValidContract(input.contract)) {
    return { status: "could-not-check", reason: "invalid-contract-id" };
  }
  let instance: xdr.ScContractInstance;
  try {
    instance = await input.rpc.getContractInstance(input.contract);
  } catch (error) {
    return { status: "could-not-check", reason: isNotFound(error) ? "no-contract" : "rpc-failed" };
  }
  const executable = instance.executable;
  switch (executable.type) {
    case "contractExecutableWasm": {
      const hash = bytesToHex(executable.wasmHash.toBytes());
      const release = findRelease(input.network, hash, input.knownReleases);
      if (release === undefined) return { status: "unknown", reason: "unlisted", hash };
      return { status: "known", hash, release: release.release };
    }
    case "contractExecutableStellarAsset":
      // A built-in token contract has no Wasm. It can never be an org contract.
      return { status: "unknown", reason: "stellar-asset-contract" };
    default:
      // Code shared by reference to another contract. Not used by any release.
      return { status: "unknown", reason: "external-reference" };
  }
}
