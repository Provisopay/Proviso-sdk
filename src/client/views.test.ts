import { Keypair, type rpc, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { RpcError } from "../tx/build.ts";
import type { Budget, OrgConfig, PurchaseOrder, Treasury, Withdrawal } from "../types.ts";
import { encode } from "./codec.ts";
import { ArchivedEntryError, createViews, type ViewReader } from "./views.ts";

const ORG = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOLZM";
const TOKEN = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const G = Keypair.random().publicKey();
const HASH = "01".repeat(32);

const config: OrgConfig = {
  token: TOKEN,
  tiers: [{ maxAmount: 2000n, approvals: 2 }],
  inspectionSecs: 604_800,
  contestSecs: 604_800,
  frozen: false,
};
const treasury: Treasury = { unallocated: 0n, custody: 1000n };
const budget: Budget = {
  id: 1,
  nameHash: HASH,
  allocated: 1000n,
  available: 500n,
  reserved: 500n,
  spent: 0n,
  active: true,
};
const order: PurchaseOrder = {
  id: 1n,
  budgetId: 1,
  requester: G,
  receiver: G,
  seller: G,
  payout: G,
  arbiter: G,
  pendingArbiter: null,
  lines: [{ quantity: 10n, unitPrice: 50n, accepted: 0n }],
  total: 500n,
  paid: 0n,
  refunded: 0n,
  approvalsNeeded: 2,
  approvals: [G, G],
  approvalExpiresAt: 1,
  deliveryDeadline: 2,
  inspectionSecs: 3,
  contestSecs: 4,
  metadataHash: HASH,
  status: "Approved",
  deliveryCount: 0,
};
const withdrawal: Withdrawal = { id: 1n, to: G, amount: 5n, requestedBy: G, done: false };

interface Entry {
  val: xdr.ScVal;
  liveUntil?: number;
}

/** A fake ledger: instance storage plus persistent entries keyed by their DataKey XDR. */
function fakeReader(opts: {
  instance: Record<string, unknown>;
  entries: [unknown, Entry][];
  latest?: number;
  down?: boolean;
}) {
  const calls: string[] = [];
  const key = (k: unknown) => encode({ udt: "DataKey" }, k).toXdr("base64");
  const persistent = new Map(opts.entries.map(([k, e]) => [key(k), e]));
  const instanceKey = xdr.ScVal.scvLedgerKeyContractInstance().toXdr("base64");
  const storage = Object.entries(opts.instance).map(([name, value]) => {
    const [kind, type]: [string, unknown] =
      name === "Config"
        ? ["Config", { udt: "Config" }]
        : name === "Treasury"
          ? ["Treasury", { udt: "Treasury" }]
          : name === "NextBudgetId"
            ? [name, "u32"]
            : [name, "u64"];
    return new xdr.ScMapEntry({
      key: encode({ udt: "DataKey" }, { case: kind, values: [] }),
      val: encode(type as never, value),
    });
  });
  const contractAddress = xdr.ScAddress.scAddressTypeContract(new xdr.ContractId(Buffer.alloc(32)));
  const entry = (k: xdr.ScVal, val: xdr.ScVal, liveUntil?: number): rpc.Api.LedgerEntryResult => ({
    key: xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: contractAddress,
        key: k,
        durability: xdr.ContractDataDurability.persistent,
      }),
    ),
    val: xdr.LedgerEntryData.contractData(
      new xdr.ContractDataEntry({
        ext: xdr.ExtensionPoint.v0(),
        contract: contractAddress,
        key: k,
        durability: xdr.ContractDataDurability.persistent,
        val,
      }),
    ),
    ...(liveUntil === undefined ? {} : { liveUntilLedgerSeq: liveUntil }),
  });
  const reader: ViewReader = {
    async getContractData(_contract, k) {
      calls.push(`data:${k.type}`);
      if (opts.down) throw new Error("connect ECONNREFUSED");
      const b64 = k.toXdr("base64");
      if (b64 === instanceKey) {
        return entry(
          k,
          xdr.ScVal.scvContractInstance(
            new xdr.ScContractInstance({
              executable: xdr.ContractExecutable.contractExecutableStellarAsset(),
              storage,
            }),
          ),
          9_000_000,
        );
      }
      const found = persistent.get(b64);
      if (found === undefined) throw { code: 404, message: "Contract data not found" };
      return entry(k, found.val, found.liveUntil ?? 9_000_000);
    },
    async getLatestLedger() {
      calls.push("latest");
      return {
        id: "x",
        sequence: opts.latest ?? 100,
        protocolVersion: "23",
        closeTime: "0",
      } as unknown as rpc.Api.GetLatestLedgerResponse;
    },
  };
  return { reader, calls };
}

const instance = {
  Config: config,
  Treasury: treasury,
  NextBudgetId: 2,
  NextPoId: 3n,
  NextWithdrawalId: 2n,
};
const entries: [unknown, Entry][] = [
  [{ case: "Budget", values: [1] }, { val: encode({ udt: "Budget" }, budget) }],
  [{ case: "Po", values: [1n] }, { val: encode({ udt: "PurchaseOrder" }, order) }],
  [{ case: "Withdrawal", values: [1n] }, { val: encode({ udt: "Withdrawal" }, withdrawal) }],
  [{ case: "Member", values: [G] }, { val: encode("u32", 3) }],
];

describe("views read the ledger", () => {
  const { reader, calls } = fakeReader({ instance, entries });
  const views = createViews(reader, ORG);

  it("returns every SDK type", async () => {
    expect(await views.config()).toEqual(config);
    expect(await views.treasury()).toEqual(treasury);
    expect(await views.budget(1)).toEqual(budget);
    expect(await views.po(1n)).toEqual(order);
    expect(await views.withdrawal(1n)).toEqual(withdrawal);
    expect(await views.member(G)).toEqual(["admin", "finance"]);
    expect(calls).not.toContain("simulate");
  });

  it("a non-member has no roles", async () => {
    expect(await views.member(Keypair.random().publicKey())).toEqual([]);
  });

  it("missing entries get the contract's own error numbers", async () => {
    await expect(views.budget(5)).rejects.toMatchObject({ name: "ProvisoError", code: 40 });
    await expect(views.po(3n)).rejects.toMatchObject({ code: 60 });
    await expect(views.po(0n)).rejects.toMatchObject({ code: 60 });
    await expect(views.withdrawal(9n)).rejects.toMatchObject({ code: 44 });
    await expect(views.delivery(1n, 1)).rejects.toMatchObject({ code: 80 });
    // A delivery of an order that does not exist is a missing delivery, as on the contract.
    await expect(views.delivery(3n, 1)).rejects.toMatchObject({ code: 80 });
  });

  it("a fresh contract that handed out no ids yet reports missing entries, not a broken contract", async () => {
    // storage.rs writes NextPoId, NextBudgetId and NextWithdrawalId only with the first id.
    const { reader } = fakeReader({
      instance: { Config: instance.Config, Treasury: instance.Treasury },
      entries: [],
    });
    const fresh = createViews(reader, ORG);
    await expect(fresh.po(1n)).rejects.toMatchObject({ name: "ProvisoError", code: 60 });
    await expect(fresh.budget(1)).rejects.toMatchObject({ code: 40 });
    await expect(fresh.withdrawal(1n)).rejects.toMatchObject({ code: 44 });
    await expect(fresh.delivery(1n, 1)).rejects.toMatchObject({ code: 80 });
  });
});

describe("archived entries", () => {
  it("an order below the next number that is not served is archived, not missing", async () => {
    const { reader } = fakeReader({ instance, entries });
    const views = createViews(reader, ORG);
    await expect(views.po(2n)).rejects.toBeInstanceOf(ArchivedEntryError);
    await expect(views.budget(1)).resolves.toBeTruthy();
  });

  it("an entry whose lifetime has ended is archived even when served", async () => {
    const old: [unknown, Entry][] = [
      [
        { case: "Po", values: [1n] },
        { val: encode({ udt: "PurchaseOrder" }, order), liveUntil: 50 },
      ],
    ];
    const { reader } = fakeReader({ instance, entries: old, latest: 51 });
    await expect(createViews(reader, ORG).po(1n)).rejects.toBeInstanceOf(ArchivedEntryError);
    const { reader: live } = fakeReader({ instance, entries: old, latest: 50 });
    await expect(createViews(live, ORG).po(1n)).resolves.toEqual(order);
  });

  it("a delivery up to the order's count that is not served is archived", async () => {
    const withDelivery = { ...order, deliveryCount: 2 };
    const { reader } = fakeReader({
      instance,
      entries: [
        [{ case: "Po", values: [1n] }, { val: encode({ udt: "PurchaseOrder" }, withDelivery) }],
      ],
    });
    const views = createViews(reader, ORG);
    await expect(views.delivery(1n, 2)).rejects.toBeInstanceOf(ArchivedEntryError);
    await expect(views.delivery(1n, 3)).rejects.toMatchObject({ code: 80 });
  });
});

describe("failures", () => {
  it("a network failure is an RpcError, never a contract error", async () => {
    const { reader } = fakeReader({ instance, entries, down: true });
    const views = createViews(reader, ORG);
    await expect(views.po(1n)).rejects.toBeInstanceOf(RpcError);
    await expect(views.config()).rejects.toBeInstanceOf(RpcError);
    await expect(views.member(G)).rejects.toBeInstanceOf(RpcError);
  });

  it("a value that does not match the spec is reported, not guessed", async () => {
    const { reader } = fakeReader({
      instance,
      entries: [[{ case: "Po", values: [1n] }, { val: encode({ udt: "Budget" }, budget) }]],
    });
    await expect(createViews(reader, ORG).po(1n)).rejects.toThrow(/did not match the spec/);
  });

  it("a contract without org storage is reported", async () => {
    const { reader } = fakeReader({ instance: {}, entries: [] });
    await expect(createViews(reader, ORG).config()).rejects.toThrow(/has no Config/);
  });
});
