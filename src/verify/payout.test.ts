import { Asset, Keypair, type rpc, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { checkPayout, type PayoutReader } from "./payout.ts";

const ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const SELLER = Keypair.random().publicKey();
const CONTRACT = "CA3D5KRYM6CB7OWQ6TWYRR3Z4T7GNZLKERYNZGGA5SOAOPIFY6YQGAXE";
const token = { code: "USDC", issuer: ISSUER };

const AUTHORIZED = 1;
const MAINTAIN = 2;

function trustline(
  opts: { balance: bigint; limit: bigint; flags: number; buying?: bigint },
  account = SELLER,
): xdr.TrustLineEntry {
  const ext =
    opts.buying === undefined
      ? xdr.TrustLineEntryExt.v0()
      : xdr.TrustLineEntryExt.v1(
          new xdr.TrustLineEntryV1({
            liabilities: new xdr.Liabilities({ buying: opts.buying, selling: 0n }),
            ext: xdr.TrustLineEntryV1Ext.v0(),
          }),
        );
  return new xdr.TrustLineEntry({
    accountId: Keypair.fromPublicKey(account).xdrPublicKey(),
    asset: new Asset(token.code, token.issuer).toTrustLineXdrObject(),
    balance: opts.balance,
    limit: opts.limit,
    flags: opts.flags,
    ext,
  });
}

interface Fake {
  account?: "missing" | "error";
  line?: xdr.TrustLineEntry | "missing" | "error";
  balance?: rpc.Api.BalanceResponse | "error";
}

function reader(fake: Fake): PayoutReader & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    getAccountEntry: (address) => {
      calls.push(`account:${address}`);
      if (fake.account === "missing")
        return Promise.reject(new Error(`Account not found: ${address}`));
      if (fake.account === "error") return Promise.reject(new Error("fetch failed"));
      return Promise.resolve({} as xdr.AccountEntry);
    },
    getTrustline: (account, asset) => {
      calls.push(`trustline:${account}:${asset.getCode()}`);
      if (fake.line === undefined || fake.line === "missing") {
        return Promise.reject(new Error(`Trustline for USDC:${ISSUER} not found for ${account}`));
      }
      if (fake.line === "error") return Promise.reject(new Error("socket hang up"));
      return Promise.resolve(fake.line);
    },
    getAssetBalance: (address) => {
      calls.push(`balance:${address}`);
      if (fake.balance === undefined || fake.balance === "error") {
        return Promise.reject(new Error("fetch failed"));
      }
      return Promise.resolve(fake.balance);
    },
  };
}

describe("checkPayout for accounts", () => {
  it("is ready when the trustline is authorized with room", async () => {
    const r = reader({ line: trustline({ balance: 100n, limit: 1000n, flags: AUTHORIZED }) });
    const result = await checkPayout({ reader: r, token, payout: SELLER, amount: 500n });
    expect(result).toEqual({ status: "ready", room: 900n });
    expect(r.calls).toEqual([`account:${SELLER}`, `trustline:${SELLER}:USDC`]);
  });

  it("is ready when the amount exactly equals the remaining room", async () => {
    const r = reader({
      line: trustline({ balance: 100n, limit: 1000n, flags: AUTHORIZED, buying: 400n }),
    });
    expect(await checkPayout({ reader: r, token, payout: SELLER, amount: 500n })).toEqual({
      status: "ready",
      room: 500n,
    });
    const over = await checkPayout({ reader: r, token, payout: SELLER, amount: 501n });
    expect(over.status).toBe("limit-reached");
    expect(over.status === "limit-reached" && over.room).toBe(500n);
  });

  it("reports a missing account with the next step", async () => {
    const r = reader({ account: "missing" });
    const result = await checkPayout({ reader: r, token, payout: SELLER, amount: 1n });
    expect(result.status).toBe("missing-account");
    expect(result.status === "missing-account" && result.nextStep).toMatch(/fund it with XLM/);
    expect(r.calls).toHaveLength(1);
  });

  it("reports a missing trustline", async () => {
    const result = await checkPayout({
      reader: reader({ line: "missing" }),
      token,
      payout: SELLER,
      amount: 1n,
    });
    expect(result.status).toBe("missing-trustline");
    expect(result.status === "missing-trustline" && result.nextStep).toMatch(/trustline for USDC/);
  });

  it("reports an unauthorized trustline, with a different step for maintain-only", async () => {
    const plain = await checkPayout({
      reader: reader({ line: trustline({ balance: 0n, limit: 1000n, flags: 0 }) }),
      token,
      payout: SELLER,
      amount: 1n,
    });
    expect(plain.status).toBe("unauthorized");
    expect(plain.status === "unauthorized" && plain.nextStep).toMatch(/issuer's checks/);
    const maintain = await checkPayout({
      reader: reader({ line: trustline({ balance: 0n, limit: 1000n, flags: MAINTAIN }) }),
      token,
      payout: SELLER,
      amount: 1n,
    });
    expect(maintain.status === "unauthorized" && maintain.nextStep).toMatch(/not receive more/);
  });

  it("reports limit reached and how much room is left", async () => {
    const r = reader({ line: trustline({ balance: 999n, limit: 1000n, flags: AUTHORIZED }) });
    const result = await checkPayout({ reader: r, token, payout: SELLER, amount: 2n });
    expect(result).toMatchObject({ status: "limit-reached", room: 1n });
    const full = reader({
      line: trustline({ balance: 1000n, limit: 1000n, flags: AUTHORIZED, buying: 5n }),
    });
    expect(await checkPayout({ reader: full, token, payout: SELLER, amount: 1n })).toMatchObject({
      status: "limit-reached",
      room: 0n,
    });
  });

  it("is could-not-check when a lookup fails, never ready", async () => {
    for (const fake of [{ account: "error" }, { line: "error" }] as const) {
      const result = await checkPayout({ reader: reader(fake), token, payout: SELLER, amount: 1n });
      expect(result.status).toBe("could-not-check");
      expect(result.status === "could-not-check" && result.nextStep).toMatch(/Do not acknowledge/);
    }
  });

  it("treats the issuer's own account as ready without reading the ledger", async () => {
    const r = reader({ account: "error" });
    const result = await checkPayout({ reader: r, token, payout: ISSUER, amount: 10n ** 20n });
    expect(result.status).toBe("ready");
    expect(result.status === "ready" && result.note).toMatch(/burned/);
    expect(r.calls).toEqual([]);
  });

  it("rejects text that is not an address", async () => {
    for (const bad of ["", "seller@example.com", SELLER.toLowerCase(), `${SELLER}X`]) {
      const result = await checkPayout({ reader: reader({}), token, payout: bad, amount: 1n });
      expect(result.status, bad).toBe("invalid-address");
    }
  });

  it("refuses non-bigint or negative amounts", async () => {
    const r = reader({ line: trustline({ balance: 0n, limit: 10n, flags: AUTHORIZED }) });
    expect((await checkPayout({ reader: r, token, payout: SELLER, amount: -1n })).status).toBe(
      "could-not-check",
    );
    expect(
      (await checkPayout({ reader: r, token, payout: SELLER, amount: 5 as unknown as bigint }))
        .status,
    ).toBe("could-not-check");
    expect(r.calls).toEqual([]);
  });
});

describe("checkPayout for contract addresses", () => {
  const balance = (amount: string, authorized: boolean): rpc.Api.BalanceResponse => ({
    latestLedger: 1,
    balanceEntry: { amount, authorized, clawback: false },
  });

  it("is ready with a note when an authorized balance exists", async () => {
    const r = reader({ balance: balance("250", true) });
    const result = await checkPayout({ reader: r, token, payout: CONTRACT, amount: 1000n });
    expect(result.status).toBe("ready");
    expect(result.status === "ready" && result.note).toMatch(/contract/);
    expect(r.calls).toEqual([`balance:${CONTRACT}`]);
  });

  it("explains an unverified contract with no balance entry", async () => {
    const r = reader({ balance: { latestLedger: 1 } });
    const result = await checkPayout({ reader: r, token, payout: CONTRACT, amount: 1n });
    expect(result.status).toBe("contract-unverified");
  });

  it("reports unauthorized balances and failed lookups", async () => {
    expect(
      (
        await checkPayout({
          reader: reader({ balance: balance("0", false) }),
          token,
          payout: CONTRACT,
          amount: 1n,
        })
      ).status,
    ).toBe("unauthorized");
    expect(
      (
        await checkPayout({
          reader: reader({ balance: "error" }),
          token,
          payout: CONTRACT,
          amount: 1n,
        })
      ).status,
    ).toBe("could-not-check");
  });
});
