import { Contract, Keypair, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { encode } from "../client/codec.ts";
import { EVENTS, type EventSpec, type SpecType } from "../generated/org.ts";
import { decodeEvent, EventDecodeError, isOrgEvent, type RawEvent } from "./index.ts";

const ORG = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOLZM";
const TOKEN = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const G = Keypair.random().publicKey();
const I128_MAX = (1n << 127n) - 1n;

/** A sample value of each spec type, so every event can be built from its spec. */
function sample(type: SpecType, name: string): unknown {
  if (typeof type === "string") {
    switch (type) {
      case "bool":
        return true;
      case "u32":
        return name === "version" ? 1 : 3;
      case "u64":
        return /_at$|_secs$|^deadline$/.test(name) ? 1_767_830_400 : 9n;
      case "i128":
        return I128_MAX;
      case "address":
        return G;
      default:
        throw new Error(type);
    }
  }
  if ("bytesN" in type) return "ab".repeat(type.bytesN);
  if ("vec" in type) return [sample(type.vec, name), sample(type.vec, name)];
  throw new Error(JSON.stringify(type));
}

function build(
  spec: EventSpec,
  overrides: Record<string, unknown> = {},
  extra?: [string, xdr.ScVal],
): RawEvent {
  const value = (f: { name: string; key: string; type: SpecType }) =>
    overrides[f.key] === undefined ? sample(f.type, f.name) : overrides[f.key];
  const entries = spec.data.map(
    (f) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(f.name), val: encode(f.type, value(f)) }),
  );
  if (extra)
    entries.push(new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(extra[0]), val: extra[1] }));
  return {
    contractId: new Contract(ORG),
    topic: [xdr.ScVal.scvSymbol(spec.topic), ...spec.topics.map((f) => encode(f.type, value(f)))],
    value: xdr.ScVal.scvMap(entries),
    id: "0000000001-0000000001",
    ledger: 1,
    txHash: "ab".repeat(32),
  };
}

const specs = Object.values(EVENTS);

describe("every event decodes", () => {
  it.each(specs.map((s) => [s.topic, s] as const))("%s", (_topic, spec) => {
    const decoded = decodeEvent(build(spec), ORG);
    expect(decoded.contract).toBe(ORG);
    expect(decoded.event.name).toBe(spec.topic);
    expect(decoded.id).toBe("0000000001-0000000001");
    const event = decoded.event as unknown as Record<string, unknown>;
    for (const f of [...spec.topics, ...spec.data]) {
      expect(event[f.key]).toEqual(sample(f.type, f.name));
    }
    expect(Object.keys(event)).toHaveLength(spec.topics.length + spec.data.length + 1);
  });

  it("keeps very large amounts exact as bigint", () => {
    const decoded = decodeEvent(build(EVENTS.payment_made, { amount: I128_MAX, spent: 1n }), ORG);
    if (decoded.event.name !== "payment_made") throw new Error("wrong event");
    expect(decoded.event.amount).toBe(I128_MAX);
    expect(decoded.event.spent).toBe(1n);
    expect(decoded.event.poId).toBe(9n);
    expect(decoded.event.budgetId).toBe(3);
  });

  it("accepts base64 XDR and a contract id as text", () => {
    const raw = build(EVENTS.po_closed);
    const asText: RawEvent = {
      contractId: ORG,
      topic: raw.topic.map((t) => (typeof t === "string" ? t : t.toXdr("base64"))),
      value: typeof raw.value === "string" ? raw.value : raw.value.toXdr("base64"),
    };
    expect(decodeEvent(asText, ORG).event).toEqual(decodeEvent(raw, ORG).event);
  });
});

describe("what is refused", () => {
  const reason = (raw: RawEvent, expected: string) => {
    let caught: unknown;
    try {
      decodeEvent(raw, ORG);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(EventDecodeError);
    expect((caught as EventDecodeError).reason).toBe(expected);
  };

  it("events from other contracts, such as the token's transfer", () => {
    reason({ ...build(EVENTS.deposited), contractId: new Contract(TOKEN) }, "other-contract");
    reason({ ...build(EVENTS.deposited), contractId: undefined }, "no-contract");
    expect(isOrgEvent({ ...build(EVENTS.deposited), contractId: TOKEN }, ORG)).toBe(false);
    expect(isOrgEvent(build(EVENTS.deposited), ORG)).toBe(true);
  });

  it("unknown names and versions", () => {
    reason({ ...build(EVENTS.frozen_set), topic: [xdr.ScVal.scvSymbol("melted")] }, "unknown-name");
    reason({ ...build(EVENTS.frozen_set), topic: [xdr.ScVal.scvU32(1)] }, "not-an-org-event");
    reason(build(EVENTS.frozen_set, { version: 2 }), "unknown-version");
    reason(build(EVENTS.frozen_set, { version: 0 }), "unknown-version");
    // A later version with different fields is "unknown version", not "bad shape".
    reason(
      build(EVENTS.frozen_set, { version: 2 }, ["reason", xdr.ScVal.scvU32(7)]),
      "unknown-version",
    );
  });

  it("extra, missing and wrong fields", () => {
    reason(build(EVENTS.po_closed, {}, ["note", xdr.ScVal.scvU32(1)]), "bad-shape");
    reason(
      {
        ...build(EVENTS.po_closed),
        topic: [xdr.ScVal.scvSymbol("po_closed"), xdr.ScVal.scvU64(1n)],
      },
      "bad-shape",
    );
    reason({ ...build(EVENTS.po_closed), value: xdr.ScVal.scvU32(1) }, "bad-shape");
    reason({ ...build(EVENTS.po_closed), value: "not base64 xdr" }, "bad-shape");
    const wrongType = build(EVENTS.deposited);
    const map =
      typeof wrongType.value === "string"
        ? []
        : wrongType.value.type === "scvMap"
          ? (wrongType.value.map ?? [])
          : [];
    const swapped = map.map((e) =>
      e.key.type === "scvSymbol" && e.key.sym.toString() === "amount"
        ? new xdr.ScMapEntry({ key: e.key, val: xdr.ScVal.scvU32(5) })
        : e,
    );
    reason({ ...wrongType, value: xdr.ScVal.scvMap(swapped) }, "bad-shape");
  });
});
