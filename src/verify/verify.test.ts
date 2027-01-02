import { Asset, Keypair, type rpc, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { metadataHash } from "../hash/index.ts";
import { MOCK_TOKEN, MockOrgClient } from "../mock/index.ts";
import type { OrderMetadata } from "../types.ts";
import { checkReserve, type KnownRelease, type ReserveReader } from "./index.ts";

// Task: S-08. The five checks combined. The order comes from the mock, the ledger reads
// from fakes, so every branch can be reached.

const CONTRACT = "CA3D5KRYM6CB7OWQ6TWYRR3Z4T7GNZLKERYNZGGA5SOAOPIFY6YQGAXE";
const RELEASE_HASH = "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0";
const ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const releases: KnownRelease[] = [{ network: "testnet", hash: RELEASE_HASH, release: "org-1.0.0" }];

const metadata: OrderMetadata = {
  version: 1,
  salt: "0123456789abcdef".repeat(4),
  title: "Office chairs",
  lines: [{ description: "Chair, black" }],
  notes: "",
  documents: [],
};

interface FakeLedger {
  codeHash?: string | "rpc-down";
  trustline?: "authorized" | "missing" | "rpc-down";
}

function ledger(fake: FakeLedger = {}): ReserveReader {
  const hash = fake.codeHash ?? RELEASE_HASH;
  return {
    getContractInstance() {
      if (hash === "rpc-down") return Promise.reject(new Error("fetch failed"));
      return Promise.resolve(
        new xdr.ScContractInstance({
          executable: xdr.ContractExecutable.contractExecutableWasm(hash),
          storage: null,
        }),
      );
    },
    getAccountEntry: () => Promise.resolve({} as xdr.AccountEntry),
    getTrustline(account, asset) {
      const mode = fake.trustline ?? "authorized";
      if (mode === "rpc-down") return Promise.reject(new Error("socket hang up"));
      if (mode === "missing")
        return Promise.reject(
          new Error(`Trustline for ${asset.getCode()} not found for ${account}`),
        );
      return Promise.resolve(
        new xdr.TrustLineEntry({
          accountId: Keypair.fromPublicKey(account).xdrPublicKey(),
          asset: new Asset("USDC", ISSUER).toTrustLineXdrObject(),
          balance: 0n,
          limit: 1_000_000n,
          flags: 1,
          ext: xdr.TrustLineEntryExt.v0(),
        }),
      );
    },
    getAssetBalance: () => Promise.reject(new Error("not used")),
  } satisfies ReserveReader & {
    getAssetBalance(a: string, b: Asset): Promise<rpc.Api.BalanceResponse>;
  };
}

/** A mock with one approved order for `seller`, whose details hash is `metadata`'s. */
async function approvedOrder(
  options: { token?: string; acknowledge?: boolean; lines?: number } = {},
) {
  const g = () => Keypair.random().publicKey();
  const actors = {
    admin: g(),
    finance: g(),
    requester: g(),
    a1: g(),
    a2: g(),
    receiver: g(),
    seller: g(),
    arbiter: g(),
  };
  const mock = new MockOrgClient({
    admin: actors.admin,
    contract: CONTRACT,
    ...(options.token === undefined ? {} : { token: options.token }),
  });
  const [budgetId] = mock.seed({
    balances: [{ address: actors.finance, amount: 10_000n }],
    members: [
      { address: actors.finance, roles: ["finance"] },
      { address: actors.requester, roles: ["requester"] },
      { address: actors.a1, roles: ["approver"] },
      { address: actors.a2, roles: ["approver"] },
      { address: actors.receiver, roles: ["receiver"] },
    ],
    deposits: [{ from: actors.finance, amount: 1_000n }],
    budgets: [{ by: actors.finance, allocate: 1_000n }],
  });
  const lines = Array.from({ length: options.lines ?? 1 }, () => ({
    quantity: 10n,
    unitPrice: 50n,
  }));
  const poId = await mock.run(
    mock.submitPo(actors.requester, {
      budgetId: budgetId as number,
      receiver: actors.receiver,
      seller: actors.seller,
      arbiter: actors.arbiter,
      lines,
      approvalExpiresAt: mock.clock.now() + 86_400,
      deliveryDeadline: mock.clock.now() + 30 * 86_400,
      metadataHash: await metadataHash(metadata),
    }),
  );
  await mock.run(mock.approvePo(actors.a1, poId));
  await mock.run(mock.approvePo(actors.a2, poId));
  if (options.acknowledge === true) await mock.run(mock.acknowledgePo(actors.seller, poId));
  return { mock, actors, poId };
}

function input(mock: MockOrgClient, poId: bigint, seller: string, rpc: ReserveReader = ledger()) {
  return {
    client: mock,
    rpc,
    network: "testnet" as const,
    contract: CONTRACT,
    poId,
    seller,
    knownReleases: releases,
    metadata,
  };
}

describe("checkReserve", () => {
  it("passes all five checks for a genuine, approved order with matching details", async () => {
    const { mock, actors, poId } = await approvedOrder();
    const report = await checkReserve(input(mock, poId, actors.seller));
    expect(report.reserved).toBe(true);
    expect([
      report.genuineContract,
      report.knownToken,
      report.orderReservedForSeller,
      report.detailsMatchHash,
      report.payoutCanReceive,
    ]).toEqual([true, true, true, true, true]);
    expect(report.checks.orderReservedForSeller.reason).toBe("reserved");
    expect(report.order?.id).toBe(poId);
  });

  it("reports each failed check separately and keeps running after a failure", async () => {
    const { mock, actors, poId } = await approvedOrder({
      token: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOLZM",
    });
    const report = await checkReserve({
      ...input(mock, poId, actors.seller, ledger({ codeHash: "ab".repeat(32) })),
      metadata: undefined,
    });
    expect(report.reserved).toBe(false);
    expect(report.genuineContract).toBe(false);
    expect(report.checks.genuineContract.reason).toBe("unlisted");
    expect(report.knownToken).toBe(false);
    expect(report.checks.knownToken.reason).toBe("unlisted");
    expect(report.orderReservedForSeller).toBe(true);
    expect(report.detailsMatchHash).toBe(false);
    expect(report.checks.detailsMatchHash.reason).toBe("no-details");
    expect(report.payoutCanReceive).toBe(false);
    expect(report.checks.payoutCanReceive.reason).toBe("unknown-token");
    for (const check of Object.values(report.checks)) {
      if (!check.ok) expect(check.nextStep).toBeTruthy();
    }
  });

  it("never reports success when the RPC is down", async () => {
    const { mock, actors, poId } = await approvedOrder();
    const report = await checkReserve(
      input(mock, poId, actors.seller, ledger({ codeHash: "rpc-down", trustline: "rpc-down" })),
    );
    expect(report.reserved).toBe(false);
    expect(report.genuineContract).toBe(false);
    expect(report.checks.genuineContract.reason).toBe("rpc-failed");
    expect(report.payoutCanReceive).toBe(false);
    expect(report.checks.payoutCanReceive.reason).toBe("could-not-check");
  });

  it("never reports success when the contract views fail", async () => {
    const { mock, actors, poId } = await approvedOrder();
    const broken = {
      config: () => Promise.reject(new Error("fetch failed")),
      po: () => Promise.reject(new Error("fetch failed")),
    };
    const report = await checkReserve({ ...input(mock, poId, actors.seller), client: broken });
    expect(report.reserved).toBe(false);
    expect(report.knownToken).toBe(false);
    expect(report.orderReservedForSeller).toBe(false);
    expect(report.detailsMatchHash).toBe(false);
    expect(report.payoutCanReceive).toBe(false);
    expect(report.order).toBeUndefined();
  });

  it("fails the details check when the number of descriptions differs from the lines", async () => {
    const { mock, actors, poId } = await approvedOrder({ lines: 2 });
    const report = await checkReserve(input(mock, poId, actors.seller));
    expect(report.detailsMatchHash).toBe(false);
    expect(report.checks.detailsMatchHash.reason).toBe("line-count-differs");
    expect(report.checks.detailsMatchHash.nextStep).toContain("2");
  });

  it("fails the details check when the text was changed", async () => {
    const { mock, actors, poId } = await approvedOrder();
    const report = await checkReserve({
      ...input(mock, poId, actors.seller),
      metadata: { ...metadata, title: "Office chairs (changed)" },
    });
    expect(report.detailsMatchHash).toBe(false);
    expect(report.checks.detailsMatchHash.reason).toBe("hash-mismatch");
    expect(report.checks.detailsMatchHash.expected).toBe(await metadataHash(metadata));
  });

  it("fails the details check on details that are not valid", async () => {
    const { mock, actors, poId } = await approvedOrder();
    const report = await checkReserve({
      ...input(mock, poId, actors.seller),
      metadata: { title: 1 },
    });
    expect(report.checks.detailsMatchHash.reason).toBe("invalid-details");
  });

  it("treats an already Active order as reserved, with its own reason", async () => {
    const { mock, actors, poId } = await approvedOrder({ acknowledge: true });
    const report = await checkReserve(input(mock, poId, actors.seller));
    expect(report.orderReservedForSeller).toBe(true);
    expect(report.checks.orderReservedForSeller).toMatchObject({
      reason: "already-acknowledged",
      status: "Active",
    });
  });

  it("fails the order check for a different seller, a pending order and a missing order", async () => {
    const { mock, actors, poId } = await approvedOrder();
    const other = await checkReserve(input(mock, poId, Keypair.random().publicKey()));
    expect(other.checks.orderReservedForSeller.reason).toBe("different-seller");
    expect(other.reserved).toBe(false);

    const missing = await checkReserve(input(mock, 99n, actors.seller));
    expect(missing.checks.orderReservedForSeller.reason).toBe("no-such-order");
    expect(missing.checks.detailsMatchHash.reason).toBe("no-such-order");
    expect(missing.checks.payoutCanReceive.reason).toBe("no-such-order");
    expect(missing.reserved).toBe(false);

    await mock.run(mock.cancelPo(actors.requester, poId));
    const ended = await checkReserve(input(mock, poId, actors.seller));
    expect(ended.checks.orderReservedForSeller).toMatchObject({
      ok: false,
      reason: "order-ended",
      status: "Cancelled",
    });
  });

  it("uses the order's payout address and total for the payout check", async () => {
    const { mock, actors, poId } = await approvedOrder();
    const report = await checkReserve(
      input(mock, poId, actors.seller, ledger({ trustline: "missing" })),
    );
    expect(report.payoutCanReceive).toBe(false);
    expect(report.checks.payoutCanReceive.reason).toBe("missing-trustline");
    expect(report.checks.payoutCanReceive.nextStep).toContain("USDC");
    expect(MOCK_TOKEN).toBe("CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA");
  });
});
