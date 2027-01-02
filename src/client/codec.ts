import { Address, StrKey, XdrLargeInt, xdr } from "@stellar/stellar-sdk";
import { type FieldSpec, type SpecType, TYPES } from "../generated/org.ts";

// Task: S-02. Turns SDK values into contract values and back, driven only by the
// generated spec tables. Nothing here knows a type by name, so a changed spec changes
// the behaviour without a code edit, and a value that does not fit the spec is refused
// instead of guessed.
//
// Representation in the SDK: u32 is number; u64 is bigint, except fields the spec marks
// as seconds, which are number; i128 is bigint; addresses are strings; fixed bytes are
// lowercase hex; options are `null` when absent; enums are their case name; unions are
// `{ case, values }`.

export class CodecError extends Error {
  readonly path: string;
  constructor(path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = "CodecError";
    this.path = path;
  }
}

const U32_MAX = 0xffff_ffff;
const U64_MAX = (1n << 64n) - 1n;
const I128_MAX = (1n << 127n) - 1n;
const I128_MIN = -(1n << 127n);
const HEX = /^[0-9a-f]+$/;

export interface UnionValue {
  case: string;
  values: unknown[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toBigInt(path: string, value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  throw new CodecError(path, "must be a bigint or a safe whole number");
}

function symbolCompare(a: string, b: string): number {
  // The host orders map keys by their bytes. Symbols are ASCII, so this is byte order.
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Encodes `value` as the contract type `type`. Throws `CodecError` naming the bad field. */
export function encode(type: SpecType, value: unknown, path = "value"): xdr.ScVal {
  if (typeof type === "string") {
    switch (type) {
      case "bool":
        if (typeof value !== "boolean") throw new CodecError(path, "must be true or false");
        return xdr.ScVal.scvBool(value);
      case "u32":
        if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > U32_MAX) {
          throw new CodecError(path, "must be a whole number from 0 to 4294967295");
        }
        return xdr.ScVal.scvU32(value);
      case "u64": {
        const big = toBigInt(path, value);
        if (big < 0n || big > U64_MAX)
          throw new CodecError(path, "must fit an unsigned 64-bit number");
        return new XdrLargeInt("u64", big).toU64();
      }
      case "i128": {
        if (typeof value !== "bigint") throw new CodecError(path, "amounts must be bigint");
        if (value < I128_MIN || value > I128_MAX) throw new CodecError(path, "must fit an i128");
        return new XdrLargeInt("i128", value).toI128();
      }
      case "address":
        if (
          typeof value !== "string" ||
          !(StrKey.isValidEd25519PublicKey(value) || StrKey.isValidContract(value))
        ) {
          throw new CodecError(path, "must be an account (G...) or contract (C...) address");
        }
        return new Address(value).toScVal();
      case "symbol":
        if (typeof value !== "string" || !/^[A-Za-z0-9_]{0,32}$/.test(value)) {
          throw new CodecError(path, "must be a symbol");
        }
        return xdr.ScVal.scvSymbol(value);
      case "string":
        if (typeof value !== "string") throw new CodecError(path, "must be text");
        return xdr.ScVal.scvString(value);
      case "void":
        return xdr.ScVal.scvVoid();
      default:
        throw new CodecError(path, `unsupported type ${String(type)}`);
    }
  }
  if ("bytesN" in type) {
    if (typeof value !== "string" || value.length !== type.bytesN * 2 || !HEX.test(value)) {
      throw new CodecError(
        path,
        `must be ${type.bytesN} bytes as ${type.bytesN * 2} lowercase hex characters`,
      );
    }
    return xdr.ScVal.scvBytes(Buffer.from(value, "hex"));
  }
  if ("vec" in type) {
    if (!Array.isArray(value)) throw new CodecError(path, "must be a list");
    return xdr.ScVal.scvVec(value.map((item, i) => encode(type.vec, item, `${path}[${i}]`)));
  }
  if ("option" in type) {
    if (value === null || value === undefined) return xdr.ScVal.scvVoid();
    return encode(type.option, value, path);
  }
  if ("tuple" in type) {
    if (!Array.isArray(value) || value.length !== type.tuple.length) {
      throw new CodecError(path, `must be a list of ${type.tuple.length}`);
    }
    return xdr.ScVal.scvVec(type.tuple.map((t, i) => encode(t, value[i], `${path}[${i}]`)));
  }
  const spec = TYPES[type.udt];
  if (spec === undefined) throw new CodecError(path, `unknown contract type ${type.udt}`);
  switch (spec.kind) {
    case "struct": {
      if (!isRecord(value)) throw new CodecError(path, `must be a ${spec.name} object`);
      const known = new Set(spec.fields.map((f) => f.key));
      for (const key of Object.keys(value)) {
        if (!known.has(key)) throw new CodecError(`${path}.${key}`, `not a field of ${spec.name}`);
      }
      const entries = [...spec.fields]
        .sort((a, b) => symbolCompare(a.name, b.name))
        .map((f) => {
          const item = value[f.key];
          if (item === undefined) throw new CodecError(`${path}.${f.key}`, "is missing");
          return new xdr.ScMapEntry({
            key: xdr.ScVal.scvSymbol(f.name),
            val: encode(f.type, item, `${path}.${f.key}`),
          });
        });
      return xdr.ScVal.scvMap(entries);
    }
    case "enum": {
      const found = spec.cases.find((c) => c.name === value);
      if (found === undefined) {
        throw new CodecError(path, `must be one of ${spec.cases.map((c) => c.name).join(", ")}`);
      }
      return xdr.ScVal.scvU32(found.value);
    }
    case "union": {
      if (!isRecord(value) || typeof value.case !== "string" || !Array.isArray(value.values)) {
        throw new CodecError(path, `must be { case, values } for ${spec.name}`);
      }
      const caseName = value.case;
      const values: unknown[] = value.values;
      const found = spec.cases.find((c) => c.name === caseName);
      if (found === undefined) throw new CodecError(path, `unknown case ${caseName}`);
      if (values.length !== found.types.length) {
        throw new CodecError(path, `${found.name} takes ${found.types.length} values`);
      }
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol(found.name),
        ...found.types.map((t, i) => encode(t, values[i], `${path}.${found.name}[${i}]`)),
      ]);
    }
    default:
      throw new CodecError(path, "unsupported type");
  }
}

function expect<K extends xdr.ScVal["type"]>(
  path: string,
  value: xdr.ScVal,
  kind: K,
): Extract<xdr.ScVal, { type: K }> {
  if (value.type !== kind) throw new CodecError(path, `expected ${kind}, found ${value.type}`);
  return value as Extract<xdr.ScVal, { type: K }>;
}

function i128ToBigInt(parts: { hi: bigint; lo: bigint }): bigint {
  return (parts.hi << 64n) + parts.lo;
}

/** Decodes a contract value of type `type`. Throws `CodecError` on anything off-spec. */
export function decode(type: SpecType, value: xdr.ScVal, path = "value", repr?: "number"): unknown {
  if (typeof type === "string") {
    switch (type) {
      case "bool":
        return expect(path, value, "scvBool").b;
      case "u32":
        return expect(path, value, "scvU32").u32;
      case "u64": {
        const big = expect(path, value, "scvU64").u64;
        if (repr === "number") {
          if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
            throw new CodecError(path, "is too large for a number");
          }
          return Number(big);
        }
        return big;
      }
      case "i128":
        return i128ToBigInt(expect(path, value, "scvI128").i128);
      case "address":
        return Address.fromScVal(expect(path, value, "scvAddress")).toString();
      case "symbol":
        return expect(path, value, "scvSymbol").sym.toString();
      case "string":
        return expect(path, value, "scvString").str.toString();
      case "void":
        expect(path, value, "scvVoid");
        return undefined;
      default:
        throw new CodecError(path, `unsupported type ${String(type)}`);
    }
  }
  if ("bytesN" in type) {
    const bytes = expect(path, value, "scvBytes").bytes.value;
    if (bytes.length !== type.bytesN) throw new CodecError(path, `expected ${type.bytesN} bytes`);
    return Buffer.from(bytes).toString("hex");
  }
  if ("vec" in type) {
    const items = expect(path, value, "scvVec").vec ?? [];
    return items.map((item, i) => decode(type.vec, item, `${path}[${i}]`, repr));
  }
  if ("option" in type) {
    if (value.type === "scvVoid") return null;
    return decode(type.option, value, path, repr);
  }
  if ("tuple" in type) {
    const items = expect(path, value, "scvVec").vec ?? [];
    if (items.length !== type.tuple.length) throw new CodecError(path, "wrong tuple length");
    return type.tuple.map((t, i) => decode(t, items[i] as xdr.ScVal, `${path}[${i}]`));
  }
  const spec = TYPES[type.udt];
  if (spec === undefined) throw new CodecError(path, `unknown contract type ${type.udt}`);
  switch (spec.kind) {
    case "struct": {
      return decodeFields(spec.fields, expect(path, value, "scvMap").map ?? [], path, spec.name);
    }
    case "enum": {
      const raw = expect(path, value, "scvU32").u32;
      const found = spec.cases.find((c) => c.value === raw);
      if (found === undefined) throw new CodecError(path, `unknown ${spec.name} value ${raw}`);
      return found.name;
    }
    case "union": {
      const items = expect(path, value, "scvVec").vec ?? [];
      const first = items[0];
      if (first === undefined) throw new CodecError(path, "empty union");
      const name = decode("symbol", first, path) as string;
      const found = spec.cases.find((c) => c.name === name);
      if (found === undefined) throw new CodecError(path, `unknown case ${name}`);
      if (items.length !== found.types.length + 1) throw new CodecError(path, "wrong union length");
      const values = found.types.map((t, i) =>
        decode(t, items[i + 1] as xdr.ScVal, `${path}.${name}[${i}]`),
      );
      return { case: name, values } satisfies UnionValue;
    }
    default:
      throw new CodecError(path, "unsupported type");
  }
}

/**
 * Decodes a map of named fields into an object with SDK keys. Every field must be
 * present exactly once and no other key may appear: an extra key means the data is not
 * the type the spec describes.
 */
export function decodeFields(
  fields: readonly FieldSpec[],
  entries: readonly xdr.ScMapEntry[],
  path: string,
  typeName: string,
): Record<string, unknown> {
  const byName = new Map<string, xdr.ScVal>();
  for (const entry of entries) {
    const key = entry.key;
    if (key.type !== "scvSymbol") throw new CodecError(path, "map keys must be symbols");
    const name = key.sym.toString();
    if (byName.has(name)) throw new CodecError(`${path}.${name}`, "appears twice");
    byName.set(name, entry.val);
  }
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const item = byName.get(f.name);
    if (item === undefined) throw new CodecError(`${path}.${f.name}`, `missing from ${typeName}`);
    out[f.key] = decode(f.type, item, `${path}.${f.name}`, f.repr);
    byName.delete(f.name);
  }
  for (const extra of byName.keys()) {
    throw new CodecError(`${path}.${extra}`, `is not a field of ${typeName}`);
  }
  return out;
}
