import { xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { checkCodeHash, findRelease, type KnownRelease } from "./code-hash.ts";

const CONTRACT = "CA3D5KRYM6CB7OWQ6TWYRR3Z4T7GNZLKERYNZGGA5SOAOPIFY6YQGAXE";
const RELEASE_HASH = "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0";
const OTHER_HASH = "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";

const releases: KnownRelease[] = [
  { network: "testnet", hash: RELEASE_HASH.toUpperCase(), release: "org-1.0.0-rc1" },
  { network: "mainnet", hash: OTHER_HASH, release: "org-1.0.0" },
];

function wasmInstance(hexHash: string): xdr.ScContractInstance {
  return new xdr.ScContractInstance({
    executable: xdr.ContractExecutable.contractExecutableWasm(hexHash),
    storage: null,
  });
}

function rpcReturning(instance: xdr.ScContractInstance) {
  const calls: string[] = [];
  return {
    calls,
    getContractInstance: (id: string) => {
      calls.push(id);
      return Promise.resolve(instance);
    },
  };
}

describe("checkCodeHash", () => {
  it("reports a known release by hash, ignoring case", async () => {
    const rpc = rpcReturning(wasmInstance(RELEASE_HASH));
    const result = await checkCodeHash({
      rpc,
      network: "testnet",
      contract: CONTRACT,
      knownReleases: releases,
    });
    expect(result).toEqual({ status: "known", hash: RELEASE_HASH, release: "org-1.0.0-rc1" });
    expect(rpc.calls).toEqual([CONTRACT]);
  });

  it("reports an unlisted hash as unknown and includes the hash", async () => {
    const result = await checkCodeHash({
      rpc: rpcReturning(wasmInstance("ab".repeat(32))),
      network: "testnet",
      contract: CONTRACT,
      knownReleases: releases,
    });
    expect(result).toEqual({ status: "unknown", reason: "unlisted", hash: "ab".repeat(32) });
  });

  it("does not accept a hash published for another network", async () => {
    const result = await checkCodeHash({
      rpc: rpcReturning(wasmInstance(OTHER_HASH)),
      network: "testnet",
      contract: CONTRACT,
      knownReleases: releases,
    });
    expect(result.status).toBe("unknown");
  });

  it("treats a built-in asset contract as unknown", async () => {
    const instance = new xdr.ScContractInstance({
      executable: xdr.ContractExecutable.contractExecutableStellarAsset(),
      storage: null,
    });
    const result = await checkCodeHash({
      rpc: rpcReturning(instance),
      network: "testnet",
      contract: CONTRACT,
      knownReleases: releases,
    });
    expect(result).toEqual({ status: "unknown", reason: "stellar-asset-contract" });
  });

  it("reports a missing contract as could-not-check", async () => {
    const rpc = {
      getContractInstance: () =>
        Promise.reject({ code: 404, message: "Could not obtain contract instance from server" }),
    };
    const result = await checkCodeHash({
      rpc,
      network: "testnet",
      contract: CONTRACT,
      knownReleases: releases,
    });
    expect(result).toEqual({ status: "could-not-check", reason: "no-contract" });
  });

  it("reports a failed lookup as could-not-check, never known", async () => {
    const rpc = { getContractInstance: () => Promise.reject(new Error("fetch failed")) };
    const result = await checkCodeHash({
      rpc,
      network: "testnet",
      contract: CONTRACT,
      knownReleases: releases,
    });
    expect(result).toEqual({ status: "could-not-check", reason: "rpc-failed" });
  });

  it("rejects an invalid contract ID without calling the network", async () => {
    const rpc = rpcReturning(wasmInstance(RELEASE_HASH));
    for (const bad of [
      "",
      "not-an-id",
      "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
    ]) {
      const result = await checkCodeHash({
        rpc,
        network: "testnet",
        contract: bad,
        knownReleases: releases,
      });
      expect(result).toEqual({ status: "could-not-check", reason: "invalid-contract-id" });
    }
    expect(rpc.calls).toEqual([]);
  });

  it("ignores malformed entries in the release list", () => {
    const bad: KnownRelease[] = [{ network: "testnet", hash: "short", release: "x" }];
    expect(findRelease("testnet", "short", bad)).toBeUndefined();
    expect(findRelease("testnet", RELEASE_HASH.toUpperCase(), releases)?.release).toBe(
      "org-1.0.0-rc1",
    );
  });
});
