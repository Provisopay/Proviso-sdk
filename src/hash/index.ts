import type { Hash, OrderMetadata } from "../types.ts";

// LOCKED. Task: S-07. RFC 8785 canonical JSON, then SHA-256.
//
// The API must produce exactly the same hash from the same details, so the rules are
// spelled out here and in test/vectors/metadata-hash.json:
//
// 1. The details must match `OrderMetadata` exactly. Unknown fields, missing fields,
//    wrong types and broken Unicode (lone surrogates) are rejected, never silently fixed.
// 2. Text is hashed as given. No trimming and no Unicode normalization: "é" written as
//    one code point and as "e" plus a combining accent are different details and give
//    different hashes. Whoever stores the details must store the exact text.
// 3. The canonical text follows RFC 8785: object keys sorted by UTF-16 code units, no
//    whitespace, strings escaped as JSON.stringify does, integers without a fraction.
// 4. The hash is SHA-256 over the UTF-8 bytes of that text, as 64 lowercase hex characters.

const HEX_64 = /^[0-9a-f]{64}$/;
/** A high surrogate without a low one after it, or a low one without a high one before it. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export class MetadataError extends Error {
  /** Path to the bad field, such as `lines[2].description`. */
  readonly path: string;

  constructor(path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = "MetadataError";
    this.path = path;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function expectKeys(path: string, value: Record<string, unknown>, keys: readonly string[]): void {
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new MetadataError(`${path}.${key}`, "unknown field");
  }
  for (const key of keys) {
    if (!(key in value)) throw new MetadataError(`${path}.${key}`, "missing field");
  }
}

function expectText(path: string, value: unknown): string {
  if (typeof value !== "string") throw new MetadataError(path, "must be text");
  if (LONE_SURROGATE.test(value)) throw new MetadataError(path, "broken Unicode text");
  return value;
}

function expectHex(path: string, value: unknown): Hash {
  const text = expectText(path, value);
  if (!HEX_64.test(text)) throw new MetadataError(path, "must be 64 lowercase hex characters");
  return text;
}

function expectList(path: string, value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new MetadataError(path, "must be a list");
  return value;
}

/**
 * Checks that unknown data is exactly an `OrderMetadata` and returns a clean copy with
 * only the known fields. Throws `MetadataError` naming the first bad field.
 */
export function validateMetadata(input: unknown): OrderMetadata {
  if (!isRecord(input)) throw new MetadataError("metadata", "must be an object");
  expectKeys("metadata", input, ["version", "salt", "title", "lines", "notes", "documents"]);
  if (input.version !== 1) throw new MetadataError("metadata.version", "must be 1");
  const lines = expectList("metadata.lines", input.lines).map((line, i) => {
    const path = `metadata.lines[${i}]`;
    if (!isRecord(line)) throw new MetadataError(path, "must be an object");
    expectKeys(path, line, ["description"]);
    return { description: expectText(`${path}.description`, line.description) };
  });
  const documents = expectList("metadata.documents", input.documents).map((doc, i) => {
    const path = `metadata.documents[${i}]`;
    if (!isRecord(doc)) throw new MetadataError(path, "must be an object");
    expectKeys(path, doc, ["sha256"]);
    return { sha256: expectHex(`${path}.sha256`, doc.sha256) };
  });
  return {
    version: 1,
    salt: expectHex("metadata.salt", input.salt),
    title: expectText("metadata.title", input.title),
    lines,
    notes: expectText("metadata.notes", input.notes),
    documents,
  };
}

/** RFC 8785 serialization of plain JSON data: sorted keys, no whitespace. */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new MetadataError("canonicalize", "number is not finite");
    return JSON.stringify(value);
  }
  if (typeof value === "string") {
    if (LONE_SURROGATE.test(value)) throw new MetadataError("canonicalize", "broken Unicode text");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  if (isRecord(value)) {
    // RFC 8785 sorts keys by UTF-16 code units, which is what the default sort does.
    const keys = Object.keys(value).sort();
    const parts = keys.map((key) => `${JSON.stringify(key)}:${canonicalize(value[key])}`);
    return `{${parts.join(",")}}`;
  }
  throw new MetadataError("canonicalize", `cannot serialize a ${typeof value}`);
}

/** The exact text that is hashed. Validates first, so it fails on anything unexpected. */
export function canonicalMetadata(metadata: unknown): string {
  return canonicalize(validateMetadata(metadata));
}

async function sha256Hex(text: string): Promise<Hash> {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The on-chain fingerprint of an order's private details. */
export async function metadataHash(metadata: OrderMetadata): Promise<Hash> {
  return sha256Hex(canonicalMetadata(metadata));
}
