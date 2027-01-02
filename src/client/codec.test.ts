import { Keypair, scValToNative, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { TYPES } from "../generated/org.ts";
import type { Delivery, PoInput, PurchaseOrder } from "../types.ts";
import { CodecError, decode, encode } from "./codec.ts";

const G = Keypair.random().publicKey();
const C = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOLZM";
const HASH = "09".repeat(32);
const I128_MAX = (1n << 127n) - 1n;
const I128_MIN = -(1n << 127n);
const U64_MAX = (1n << 64n) - 1n;

const order: PurchaseOrder = {
  id: 7n,
  budgetId: 1,
  requester: G,
  receiver: G,
  seller: C,
  payout: G,
  arbiter: C,
  pendingArbiter: null,
  lines: [{ quantity: 10n, unitPrice: 50n, accepted: 8n }],
  total: 500n,
  paid: 400n,
  refunded: 0n,
  approvalsNeeded: 2,
  approvals: [G, G],
  approvalExpiresAt: 1_767_830_400,
  deliveryDeadline: 1_769_817_600,
  inspectionSecs: 604_800,
  contestSecs: 604_800,
  metadataHash: HASH,
  status: "Active",
  deliveryCount: 1,
};

describe("struct round trips", () => {
  it("keeps every field of an order, including the i128 and u64 limits", () => {
    const extreme: PurchaseOrder = {
      ...order,
      total: I128_MAX,
      refunded: I128_MIN,
      lines: [{ quantity: U64_MAX, unitPrice: I128_MAX, accepted: 0n }],
      pendingArbiter: C,
      status: "Cancelled",
    };
    const encoded = encode({ udt: "PurchaseOrder" }, extreme);
    expect(decode({ udt: "PurchaseOrder" }, encoded)).toEqual(extreme);
  });

  it("writes map keys in byte order, as the host requires", () => {
    const encoded = encode({ udt: "PurchaseOrder" }, order);
    if (encoded.type !== "scvMap") throw new Error("not a map");
    const keys = (encoded.map ?? []).map((e) =>
      e.key.type === "scvSymbol" ? e.key.sym.toString() : "?",
    );
    expect(keys).toEqual([...keys].sort());
    expect(keys).toHaveLength(
      TYPES.PurchaseOrder?.kind === "struct" ? TYPES.PurchaseOrder.fields.length : -1,
    );
  });

  it("agrees with the Stellar SDK's own i128 reading, negative values included", () => {
    for (const value of [0n, 1n, -1n, I128_MAX, I128_MIN, -(1n << 64n), (1n << 64n) + 5n]) {
      const encoded = encode("i128", value);
      expect(scValToNative(encoded)).toBe(value);
      expect(decode("i128", encoded)).toBe(value);
    }
  });

  it("keeps options and seconds fields", () => {
    const delivery: Delivery = {
      poId: 7n,
      number: 1,
      claimed: [10n],
      accepted: [8n],
      evidenceHash: HASH,
      reviewHash: null,
      inspectionEndsAt: 1_767_830_400,
      contestEndsAt: null,
      status: "Submitted",
    };
    expect(decode({ udt: "Delivery" }, encode({ udt: "Delivery" }, delivery))).toEqual(delivery);
    const reviewed = {
      ...delivery,
      reviewHash: "ab".repeat(32),
      contestEndsAt: 1_768_435_200,
      status: "Contestable" as const,
    };
    expect(decode({ udt: "Delivery" }, encode({ udt: "Delivery" }, reviewed))).toEqual(reviewed);
  });

  it("encodes unions as a symbol followed by the values", () => {
    const key = encode({ udt: "DataKey" }, { case: "Delivery", values: [7n, 2] });
    expect(key.type).toBe("scvVec");
    expect(decode({ udt: "DataKey" }, key)).toEqual({ case: "Delivery", values: [7n, 2] });
    const config = encode({ udt: "DataKey" }, { case: "Config", values: [] });
    expect(config.toXdr("base64")).toBe(
      xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Config")]).toXdr("base64"),
    );
  });
});

describe("encode refuses what does not fit the spec", () => {
  const input: PoInput = {
    budgetId: 1,
    receiver: G,
    seller: C,
    arbiter: C,
    lines: [{ quantity: 10n, unitPrice: 50n }],
    approvalExpiresAt: 1,
    deliveryDeadline: 2,
    metadataHash: HASH,
  };
  const bad = (value: unknown, path: string) => {
    let caught: unknown;
    try {
      encode({ udt: "PoInput" }, value);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(CodecError);
    expect((caught as CodecError).path).toBe(path);
  };

  it("names the bad field", () => {
    bad({ ...input, extra: 1 }, "value.extra");
    const { seller: _seller, ...missing } = input;
    bad(missing, "value.seller");
    bad({ ...input, lines: [{ quantity: 10n, unitPrice: 50 }] }, "value.lines[0].unitPrice");
    bad(
      { ...input, lines: [{ quantity: 10n, unitPrice: I128_MAX + 1n }] },
      "value.lines[0].unitPrice",
    );
    bad({ ...input, lines: [{ quantity: -1n, unitPrice: 50n }] }, "value.lines[0].quantity");
    bad({ ...input, lines: [{ quantity: 1.5, unitPrice: 50n }] }, "value.lines[0].quantity");
    bad({ ...input, metadataHash: "0X".repeat(32) }, "value.metadataHash");
    bad({ ...input, metadataHash: "09".repeat(31) }, "value.metadataHash");
    bad({ ...input, receiver: "not an address" }, "value.receiver");
    bad({ ...input, budgetId: 4_294_967_296 }, "value.budgetId");
    bad({ ...input, budgetId: 1n }, "value.budgetId");
  });

  it("refuses unknown enum cases and union shapes", () => {
    expect(() => encode({ udt: "PoStatus" }, "Open")).toThrow(CodecError);
    expect(() => encode({ udt: "DataKey" }, { case: "Po", values: [] })).toThrow(/takes 1 values/);
    expect(() => encode({ udt: "DataKey" }, { case: "Nope", values: [] })).toThrow(/unknown case/);
    expect(() => encode({ udt: "Nothing" }, {})).toThrow(/unknown contract type/);
  });
});

describe("decode refuses what does not match the spec", () => {
  const entries = (pairs: [string, xdr.ScVal][]) =>
    xdr.ScVal.scvMap(
      pairs.map(([k, v]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: v })),
    );

  it("reports extra, duplicate and missing keys", () => {
    const good = encode({ udt: "Treasury" }, { unallocated: 1n, custody: 2n });
    expect(decode({ udt: "Treasury" }, good)).toEqual({ unallocated: 1n, custody: 2n });
    const i = (n: bigint) => encode("i128", n);
    expect(() =>
      decode(
        { udt: "Treasury" },
        entries([
          ["custody", i(2n)],
          ["unallocated", i(1n)],
          ["extra", i(3n)],
        ]),
      ),
    ).toThrow(/extra: is not a field of Treasury/);
    expect(() => decode({ udt: "Treasury" }, entries([["custody", i(2n)]]))).toThrow(
      /unallocated: missing/,
    );
    expect(() =>
      decode(
        { udt: "Treasury" },
        entries([
          ["custody", i(2n)],
          ["custody", i(2n)],
          ["unallocated", i(1n)],
        ]),
      ),
    ).toThrow(/appears twice/);
  });

  it("reports wrong kinds and out-of-range values", () => {
    expect(() => decode("u32", xdr.ScVal.scvU64(1n))).toThrow(/expected scvU32, found scvU64/);
    expect(() => decode({ udt: "PoStatus" }, xdr.ScVal.scvU32(9))).toThrow(
      /unknown PoStatus value 9/,
    );
    expect(() => decode({ bytesN: 32 }, xdr.ScVal.scvBytes(Buffer.alloc(31)))).toThrow(
      /expected 32 bytes/,
    );
    expect(() => decode("u64", xdr.ScVal.scvU64(U64_MAX), "t", "number")).toThrow(/too large/);
    expect(decode("u64", xdr.ScVal.scvU64(U64_MAX))).toBe(U64_MAX);
    expect(decode({ option: "u64" }, xdr.ScVal.scvVoid())).toBeNull();
  });
});
