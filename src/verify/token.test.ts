import { Asset, Keypair, Networks, StrKey } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  assetContractAddress,
  checkToken,
  KNOWN_TOKENS,
  UnknownNetworkError,
  USDC_ISSUERS,
} from "./token.ts";

const MAINNET_USDC = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
const TESTNET_USDC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

describe("known token list", () => {
  it("derives every address from its issuer with the Stellar SDK", () => {
    for (const token of KNOWN_TOKENS) {
      const passphrase = token.network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET;
      const derived = new Asset(token.code, token.issuer).contractId(passphrase);
      expect(derived, `${token.symbol} on ${token.network}`).toBe(token.address);
      expect(assetContractAddress(token.code, token.issuer, token.network)).toBe(token.address);
      expect(StrKey.isValidEd25519PublicKey(token.issuer)).toBe(true);
      expect(StrKey.isValidContract(token.address)).toBe(true);
      expect(token.source).toMatch(/^https:\/\/developers\.circle\.com\//);
    }
  });

  it("holds Circle's USDC for mainnet and testnet with 7 decimals", () => {
    expect(assetContractAddress("USDC", USDC_ISSUERS.mainnet, "mainnet")).toBe(MAINNET_USDC);
    expect(assetContractAddress("USDC", USDC_ISSUERS.testnet, "testnet")).toBe(TESTNET_USDC);
    expect(KNOWN_TOKENS.map((t) => [t.network, t.symbol, t.decimals])).toEqual([
      ["mainnet", "USDC", 7],
      ["testnet", "USDC", 7],
    ]);
  });
});

describe("checkToken", () => {
  it("knows USDC by network and address", () => {
    const result = checkToken("mainnet", MAINNET_USDC);
    expect(result.status).toBe("known");
    if (result.status === "known") {
      expect(result.token.issuer).toBe(USDC_ISSUERS.mainnet);
    }
    expect(checkToken("testnet", TESTNET_USDC).status).toBe("known");
  });

  it("does not know a fake token that calls itself USDC", () => {
    const fakeIssuer = Keypair.random().publicKey();
    const fake = assetContractAddress("USDC", fakeIssuer, "mainnet");
    expect(fake).not.toBe(MAINNET_USDC);
    expect(checkToken("mainnet", fake)).toEqual({ status: "unknown", reason: "unlisted" });
  });

  it("does not accept the testnet address on mainnet or the reverse", () => {
    expect(checkToken("mainnet", TESTNET_USDC)).toEqual({ status: "unknown", reason: "unlisted" });
    expect(checkToken("testnet", MAINNET_USDC)).toEqual({ status: "unknown", reason: "unlisted" });
  });

  it("rejects invalid addresses, including issuer accounts and lowercase", () => {
    for (const bad of ["", "usdc", USDC_ISSUERS.mainnet, MAINNET_USDC.toLowerCase()]) {
      expect(checkToken("mainnet", bad)).toEqual({ status: "unknown", reason: "invalid-address" });
    }
  });

  it("fails clearly on an unknown network name", () => {
    expect(() => checkToken("futurenet", MAINNET_USDC)).toThrow(UnknownNetworkError);
    expect(() => checkToken("Mainnet", MAINNET_USDC)).toThrow(/Unknown network/);
    expect(() => checkToken("toString", MAINNET_USDC)).toThrow(UnknownNetworkError);
  });

  it("accepts a custom list for tests and local networks", () => {
    const testnet = KNOWN_TOKENS.find((t) => t.network === "testnet");
    if (testnet === undefined) throw new Error("testnet USDC missing");
    const local = { ...testnet, symbol: "TEST" };
    const result = checkToken("testnet", local.address, [local]);
    expect(result.status === "known" && result.token.symbol).toBe("TEST");
    expect(checkToken("testnet", local.address, []).status).toBe("unknown");
  });
});
