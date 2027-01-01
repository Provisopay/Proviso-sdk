import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { OrderMetadata } from "../types.ts";
import {
  canonicalize,
  canonicalMetadata,
  MetadataError,
  metadataHash,
  validateMetadata,
} from "./index.ts";

interface Vector {
  name: string;
  note?: string;
  input: unknown;
  canonical: string;
  sha256: string;
}

const vectors = JSON.parse(
  readFileSync(new URL("../../test/vectors/metadata-hash.json", import.meta.url), "utf8"),
) as Vector[];

const salt = "0123456789abcdef".repeat(4);
const base: OrderMetadata = {
  version: 1,
  salt,
  title: "Office chairs",
  lines: [{ description: "Chair, black" }],
  notes: "",
  documents: [],
};

describe("test vectors", () => {
  it("has at least 8 vectors", () => {
    expect(vectors.length).toBeGreaterThanOrEqual(8);
  });

  it.each(vectors.map((v) => [v.name, v]))("%s", async (_name, vector) => {
    expect(canonicalMetadata(vector.input)).toBe(vector.canonical);
    expect(await metadataHash(vector.input as OrderMetadata)).toBe(vector.sha256);
    // node:crypto is a second implementation of SHA-256, separate from WebCrypto.
    expect(createHash("sha256").update(vector.canonical, "utf8").digest("hex")).toBe(vector.sha256);
  });

  it("the one-line vector matches the hash produced by GNU coreutils sha256sum", () => {
    // Computed on 2027-01-01 with `sha256sum` over the canonical text, no trailing newline.
    const vector = vectors.find((v) => v.name === "one-line");
    expect(vector?.sha256).toBe("e779fb561fdc8acdf246d55c24e1c12a84eb31d9d99b84379256dd00030f671f");
  });
});

describe("metadataHash", () => {
  it("does not depend on key order", async () => {
    const reordered = {
      documents: [],
      notes: "",
      lines: [{ description: "Chair, black" }],
      title: "Office chairs",
      salt,
      version: 1,
    } as OrderMetadata;
    expect(await metadataHash(reordered)).toBe(await metadataHash(base));
  });

  it("changes when any value changes", async () => {
    const original = await metadataHash(base);
    const changed: OrderMetadata[] = [
      { ...base, salt: `${salt.slice(0, 63)}0` },
      { ...base, title: "Office chair" },
      { ...base, lines: [{ description: "Chair, blue" }] },
      { ...base, lines: [{ description: "Chair, black" }, { description: "" }] },
      { ...base, notes: " " },
      { ...base, documents: [{ sha256: "a".repeat(64) }] },
    ];
    const hashes = await Promise.all(changed.map(metadataHash));
    for (const [i, hash] of hashes.entries()) {
      expect(hash, `change ${i}`).not.toBe(original);
    }
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  it("treats precomposed and decomposed accents as different text", async () => {
    const a = await metadataHash({ ...base, title: "Café" });
    const b = await metadataHash({ ...base, title: "Café" });
    expect(a).not.toBe(b);
  });

  it("keeps emoji and non-ASCII text as UTF-8 in the canonical form", () => {
    const text = canonicalMetadata({ ...base, title: "Desk \u{1F4BC} 中文" });
    expect(text).toContain("Desk \u{1F4BC} 中文");
    expect(text).not.toContain("\\u");
  });

  it("escapes control characters and quotes the way JSON.stringify does", () => {
    const text = canonicalMetadata({ ...base, notes: 'a"b\\c\n\t\u0001' });
    expect(text).toContain('"notes":"a\\"b\\\\c\\n\\t\\u0001"');
  });

  it("rejects broken Unicode", () => {
    expect(() => canonicalMetadata({ ...base, title: "bad \ud800 text" })).toThrow(MetadataError);
    expect(() => canonicalMetadata({ ...base, notes: "\udc00" })).toThrow(/broken Unicode/);
    expect(() => canonicalMetadata({ ...base, title: "ok 💼" })).not.toThrow();
  });
});

describe("validateMetadata", () => {
  const cases: [string, unknown, RegExp][] = [
    ["not an object", "text", /must be an object/],
    ["null", null, /must be an object/],
    ["list", [], /must be an object/],
    ["unknown field", { ...base, extra: 1 }, /metadata\.extra: unknown field/],
    ["missing field", (({ notes: _n, ...rest }) => rest)(base), /metadata\.notes: missing field/],
    ["wrong version", { ...base, version: 2 }, /version: must be 1/],
    ["version as text", { ...base, version: "1" }, /version: must be 1/],
    ["short salt", { ...base, salt: "abc" }, /salt: must be 64 lowercase hex/],
    ["uppercase salt", { ...base, salt: salt.toUpperCase() }, /salt: must be 64 lowercase hex/],
    ["title not text", { ...base, title: 5 }, /title: must be text/],
    ["lines not a list", { ...base, lines: {} }, /lines: must be a list/],
    ["line not an object", { ...base, lines: ["x"] }, /lines\[0\]: must be an object/],
    [
      "line extra field",
      { ...base, lines: [{ description: "a", qty: 1 }] },
      /lines\[0\]\.qty: unknown field/,
    ],
    ["line description missing", { ...base, lines: [{}] }, /lines\[0\]\.description: missing/],
    ["notes null", { ...base, notes: null }, /notes: must be text/],
    ["document bad hash", { ...base, documents: [{ sha256: "x" }] }, /documents\[0\]\.sha256/],
    [
      "document extra field",
      { ...base, documents: [{ sha256: "a".repeat(64), name: "f" }] },
      /name: unknown field/,
    ],
  ];

  it.each(cases)("rejects %s", (_name, input, message) => {
    expect(() => validateMetadata(input)).toThrow(MetadataError);
    expect(() => validateMetadata(input)).toThrow(message);
  });

  it("accepts empty notes, empty lines and empty documents", () => {
    const clean = validateMetadata({ ...base, lines: [], notes: "", documents: [] });
    expect(clean).toEqual({ ...base, lines: [], notes: "", documents: [] });
  });

  it("returns a copy holding only known fields", () => {
    const clean = validateMetadata(base);
    expect(clean).not.toBe(base);
    expect(clean.lines).not.toBe(base.lines);
    expect(Object.keys(clean).sort()).toEqual([
      "documents",
      "lines",
      "notes",
      "salt",
      "title",
      "version",
    ]);
  });
});

describe("canonicalize", () => {
  it("follows RFC 8785 for the shapes used here", () => {
    expect(canonicalize({ b: 1, a: [true, null, "x"] })).toBe('{"a":[true,null,"x"],"b":1}');
    expect(canonicalize({ é: 1, z: 2, 中: 3, A: 4 })).toBe('{"A":4,"z":2,"é":1,"中":3}');
    expect(canonicalize(" ")).toBe('" "');
    expect(canonicalize(0)).toBe("0");
  });

  it("refuses values JSON cannot carry exactly", () => {
    expect(() => canonicalize(Number.NaN)).toThrow(MetadataError);
    expect(() => canonicalize(10n)).toThrow(MetadataError);
    expect(() => canonicalize(undefined)).toThrow(MetadataError);
  });
});
