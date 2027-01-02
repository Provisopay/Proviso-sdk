import { type Contract, xdr } from "@stellar/stellar-sdk";
import { CodecError, decode, decodeFields } from "../client/codec.ts";
import { EVENTS, type EventSpec, type OrgEvent } from "../generated/org.ts";
import type { Address } from "../types.ts";

// Task: S-06. Decodes contract events into typed objects. The API builds its records
// from these, so anything that does not match the spec exactly is an error, never a
// guess: an unknown name, a version this SDK does not know, an event from another
// contract, a missing or extra field.

/** The one event schema version this SDK understands. */
export const SUPPORTED_EVENT_VERSION = 1;

export type EventErrorReason =
  | "other-contract"
  | "no-contract"
  | "not-an-org-event"
  | "unknown-name"
  | "unknown-version"
  | "bad-shape";

export class EventDecodeError extends Error {
  readonly reason: EventErrorReason;
  readonly detail: string;
  constructor(reason: EventErrorReason, detail: string) {
    super(`Could not decode the event (${reason}): ${detail}`);
    this.name = "EventDecodeError";
    this.reason = reason;
    this.detail = detail;
  }
}

/**
 * One event as the RPC server gives it. `contractId` may be the SDK's `Contract`
 * object or the address as text; topics and value may be `ScVal`s or base64 XDR.
 */
export interface RawEvent {
  contractId?: Contract | Address | undefined;
  topic: readonly (xdr.ScVal | string)[];
  value: xdr.ScVal | string;
  id?: string;
  ledger?: number;
  ledgerClosedAt?: string;
  txHash?: string;
}

export interface DecodedEvent<E extends OrgEvent = OrgEvent> {
  contract: Address;
  event: E;
  /** The RPC event id, when given. Indexers deduplicate by it. */
  id: string | undefined;
  ledger: number | undefined;
  ledgerClosedAt: string | undefined;
  txHash: string | undefined;
}

function toScVal(value: xdr.ScVal | string, what: string): xdr.ScVal {
  if (typeof value !== "string") return value;
  try {
    return xdr.ScVal.fromXDR(value, "base64");
  } catch {
    throw new EventDecodeError("bad-shape", `${what} is not valid base64 XDR`);
  }
}

function contractOf(raw: RawEvent): Address {
  const id = raw.contractId;
  if (id === undefined) throw new EventDecodeError("no-contract", "the event names no contract");
  return typeof id === "string" ? id : id.contractId();
}

/** The event name from its first topic, or undefined when it is not a symbol. */
export function eventName(raw: RawEvent): string | undefined {
  const first = raw.topic[0];
  if (first === undefined) return undefined;
  const val = toScVal(first, "topic 0");
  return val.type === "scvSymbol" ? val.sym.toString() : undefined;
}

/**
 * Decodes one event of `contract`. Events of other contracts, including the token's
 * transfer events, fail with `other-contract` so callers can skip them on purpose.
 */
export function decodeEvent(raw: RawEvent, contract: Address): DecodedEvent {
  const from = contractOf(raw);
  if (from !== contract) {
    throw new EventDecodeError("other-contract", `event is from ${from}, not ${contract}`);
  }
  const name = eventName(raw);
  if (name === undefined) {
    throw new EventDecodeError("not-an-org-event", "the first topic is not a symbol");
  }
  const spec: EventSpec | undefined = Object.hasOwn(EVENTS, name)
    ? EVENTS[name as keyof typeof EVENTS]
    : undefined;
  if (spec === undefined) throw new EventDecodeError("unknown-name", `no event named ${name}`);
  const topics = raw.topic.slice(1).map((t, i) => toScVal(t, `topic ${i + 1}`));
  if (topics.length !== spec.topics.length) {
    throw new EventDecodeError(
      "bad-shape",
      `${name} has ${spec.topics.length} topics after its name, found ${topics.length}`,
    );
  }
  const data = toScVal(raw.value, "data");
  if (data.type !== "scvMap") {
    throw new EventDecodeError("bad-shape", `${name} data must be a map`);
  }
  // Version first: a later schema may change the fields, and "unknown version" is the
  // reason the indexer should see, not "bad shape".
  const versionEntry = (data.map ?? []).find(
    (entry) => entry.key.type === "scvSymbol" && entry.key.sym.toString() === "version",
  );
  const versionValue = versionEntry?.val;
  if (
    versionValue !== undefined &&
    versionValue.type === "scvU32" &&
    versionValue.u32 !== SUPPORTED_EVENT_VERSION
  ) {
    throw new EventDecodeError(
      "unknown-version",
      `${name} has schema version ${versionValue.u32}; this SDK reads version ${SUPPORTED_EVENT_VERSION}`,
    );
  }
  let fields: Record<string, unknown>;
  try {
    fields = decodeFields(spec.data, data.map ?? [], `${name}.data`, name);
    spec.topics.forEach((t, i) => {
      fields[t.key] = decode(t.type, topics[i] as xdr.ScVal, `${name}.${t.name}`, t.repr);
    });
  } catch (error) {
    if (error instanceof CodecError) throw new EventDecodeError("bad-shape", error.message);
    throw error;
  }
  const version = fields.version;
  if (version !== SUPPORTED_EVENT_VERSION) {
    throw new EventDecodeError(
      "unknown-version",
      `${name} has schema version ${String(version)}; this SDK reads version ${SUPPORTED_EVENT_VERSION}`,
    );
  }
  const event = { name, ...fields } as OrgEvent;
  return {
    contract,
    event,
    id: raw.id,
    ledger: raw.ledger,
    ledgerClosedAt: raw.ledgerClosedAt,
    txHash: raw.txHash,
  };
}

/** True when the event is from `contract` and named like an org event. Cheap pre-filter. */
export function isOrgEvent(raw: RawEvent, contract: Address): boolean {
  try {
    const name = eventName(raw);
    return contractOf(raw) === contract && name !== undefined && Object.hasOwn(EVENTS, name);
  } catch {
    return false;
  }
}
