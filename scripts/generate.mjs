// Writes src/generated/org.ts from spec/org.v1.json. Task: S-02.
//
// Usage: node scripts/generate.mjs [--check]
//
// The output has two parts: TypeScript types for every contract type and event, and
// runtime tables (TYPES, FUNCTIONS, EVENTS, ERRORS) that the encoder, decoder, client
// and event reader are driven by. Nothing in src/generated is edited by hand; --check
// fails when the file on disk differs from what the spec gives.

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const specPath = join(root, "spec", "org.v1.json");
const outPath = join(root, "src", "generated", "org.ts");
const check = process.argv.includes("--check");

const specText = readFileSync(specPath, "utf8");
const spec = JSON.parse(specText);
const sha256 = createHash("sha256").update(specText).digest("hex");

/** Contract u64 fields that hold Unix seconds, kept as number in the SDK. */
const SECONDS_FIELDS = new Set([
  "approval_expires_at",
  "delivery_deadline",
  "inspection_secs",
  "contest_secs",
  "inspection_ends_at",
  "contest_ends_at",
  "deadline",
]);

const OWN = "::proviso_org::";

function shortName(full) {
  return full.slice(full.lastIndexOf("::") + 2);
}

function camel(snake) {
  return snake.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
}

/** Compact type used by the runtime tables. */
function specType(t) {
  if (typeof t === "string") {
    if (["bool", "u32", "u64", "i128", "address", "symbol", "void", "string"].includes(t)) return t;
    throw new Error(`unsupported scalar type ${t}`);
  }
  if (t.bytes_n) return { bytesN: t.bytes_n.n };
  if (t.vec) return { vec: specType(t.vec.element_type) };
  if (t.option) return { option: specType(t.option.value_type) };
  if (t.udt) return { udt: shortName(t.udt.name) };
  if (t.tuple) return { tuple: t.tuple.value_types.map(specType) };
  throw new Error(`unsupported type ${JSON.stringify(t)}`);
}

function tsType(t, fieldName) {
  if (typeof t === "string") {
    switch (t) {
      case "bool":
        return "boolean";
      case "u32":
        return "number";
      case "u64":
        return SECONDS_FIELDS.has(fieldName) ? "number" : "bigint";
      case "i128":
        return "bigint";
      case "address":
      case "symbol":
      case "string":
        return "string";
      case "void":
        return "void";
      default:
        throw new Error(t);
    }
  }
  if (t.bytesN) return "string";
  if (t.vec) return `${tsType(t.vec, fieldName)}[]`;
  if (t.option) return `${tsType(t.option, fieldName)} | null`;
  if (t.udt) return t.udt;
  if (t.tuple) return `[${t.tuple.map((x) => tsType(x, fieldName)).join(", ")}]`;
  throw new Error(JSON.stringify(t));
}

function innermost(t) {
  if (typeof t === "string") return t;
  if (t.option) return innermost(t.option);
  if (t.vec) return innermost(t.vec);
  return t;
}

function field(f) {
  const type = specType(f.type);
  const out = { name: f.name, key: camel(f.name), type };
  if (innermost(type) === "u64" && SECONDS_FIELDS.has(f.name)) out.repr = "number";
  return out;
}

const structs = [];
const enums = [];
const unions = [];
let errors = null;
const functions = [];
const events = [];

for (const entry of spec) {
  if (entry.udt_struct_v0) {
    const s = entry.udt_struct_v0;
    if (!s.name.startsWith(OWN)) continue;
    structs.push({ name: shortName(s.name), fields: s.fields.map(field) });
  } else if (entry.udt_enum_v0) {
    const e = entry.udt_enum_v0;
    if (!e.name.startsWith(OWN)) continue;
    enums.push({
      name: shortName(e.name),
      cases: e.cases.map((c) => ({ name: c.name, value: c.value })),
    });
  } else if (entry.udt_union_v0) {
    const u = entry.udt_union_v0;
    if (!u.name.startsWith(OWN)) continue;
    unions.push({
      name: shortName(u.name),
      cases: u.cases.map((c) =>
        c.void_v0
          ? { name: c.void_v0.name, types: [] }
          : { name: c.tuple_v0.name, types: c.tuple_v0.type.map(specType) },
      ),
    });
  } else if (entry.udt_error_enum_v0) {
    const e = entry.udt_error_enum_v0;
    if (!e.name.startsWith(OWN)) continue;
    if (errors) throw new Error("two error enums");
    errors = e.cases.map((c) => ({ name: c.name, value: c.value, doc: c.doc }));
  } else if (entry.function_v0) {
    const f = entry.function_v0;
    if (f.name.startsWith("__")) continue;
    if (f.outputs.length > 1) throw new Error(`${f.name} has several outputs`);
    const out = f.outputs[0];
    let output = "void";
    if (out !== undefined) {
      if (!out.result) throw new Error(`${f.name} does not return a Result`);
      output = specType(out.result.ok_type);
      if (shortName(out.result.error_type.udt.name) !== "Error") throw new Error(f.name);
    }
    functions.push({
      name: f.name,
      inputs: f.inputs.map(field),
      output,
    });
  } else if (entry.event_v0) {
    const e = entry.event_v0;
    if (!e.name.startsWith(OWN)) continue;
    if (e.prefix_topics.length !== 1) throw new Error(`${e.name}: one prefix topic expected`);
    if (e.data_format !== "map") throw new Error(`${e.name}: map data expected`);
    events.push({
      name: shortName(e.name),
      topic: e.prefix_topics[0],
      topics: e.params.filter((p) => p.location === "topic_list").map(field),
      data: e.params.filter((p) => p.location === "data").map(field),
    });
  }
}

if (!errors) throw new Error("no error enum in the spec");
structs.sort((a, b) => a.name.localeCompare(b.name));
enums.sort((a, b) => a.name.localeCompare(b.name));
functions.sort((a, b) => a.name.localeCompare(b.name));
events.sort((a, b) => a.topic.localeCompare(b.topic));

const lines = [];
const w = (s = "") => lines.push(s);

w("// Generated from spec/org.v1.json by scripts/generate.mjs. Do not edit.");
w(`// Spec SHA-256: ${sha256}`);
w();
w(`export const SPEC_ID = "org.v1";`);
w(`export const SPEC_SHA256 = "${sha256}";`);
w();
w("/** A contract type, as the runtime tables describe it. */");
w("export type SpecType =");
w('  | "bool"');
w('  | "u32"');
w('  | "u64"');
w('  | "i128"');
w('  | "address"');
w('  | "symbol"');
w('  | "string"');
w('  | "void"');
w("  | { bytesN: number }");
w("  | { vec: SpecType }");
w("  | { option: SpecType }");
w("  | { udt: string }");
w("  | { tuple: SpecType[] };");
w();
w("export interface FieldSpec {");
w("  /** Name in the contract. */");
w("  name: string;");
w("  /** Name in the SDK. */");
w("  key: string;");
w("  type: SpecType;");
w("  /** u64 fields that hold Unix seconds are plain numbers in the SDK. */");
w('  repr?: "number";');
w("}");
w();
w('export interface StructSpec { kind: "struct"; name: string; fields: FieldSpec[] }');
w(
  'export interface EnumSpec { kind: "enum"; name: string; cases: { name: string; value: number }[] }',
);
w(
  'export interface UnionSpec { kind: "union"; name: string; cases: { name: string; types: SpecType[] }[] }',
);
w("export type TypeSpec = StructSpec | EnumSpec | UnionSpec;");
w("export interface FunctionSpec { name: string; inputs: FieldSpec[]; output: SpecType }");
w(
  "export interface EventSpec { name: string; topic: string; topics: FieldSpec[]; data: FieldSpec[] }",
);
w();

w("// Types");
for (const e of enums) {
  w(`export type ${e.name} = ${e.cases.map((c) => `"${c.name}"`).join(" | ")};`);
  w(
    `export const ${e.name.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase()}_VALUES: Readonly<Record<${e.name}, number>> = Object.freeze({`,
  );
  for (const c of e.cases) w(`  ${c.name}: ${c.value},`);
  w("});");
  w();
}
for (const s of structs) {
  w(`export interface ${s.name} {`);
  for (const f of s.fields) w(`  ${f.key}: ${tsType(f.type, f.name)};`);
  w("}");
  w();
}

w("// Errors");
w("export const ERROR_CODES = Object.freeze({");
for (const e of errors) w(`  ${e.name}: ${e.value},`);
w("} as const);");
w("export type ErrorName = keyof typeof ERROR_CODES;");
w("export const ERROR_NAMES: Readonly<Record<number, ErrorName>> = Object.freeze({");
for (const e of errors) w(`  ${e.value}: "${e.name}",`);
w("});");
w("export const ERROR_DOCS: Readonly<Record<ErrorName, string>> = Object.freeze({");
for (const e of errors) w(`  ${e.name}: ${JSON.stringify(e.doc)},`);
w("});");
w();

w("// Events");
for (const e of events) {
  w(`export interface ${e.name}Event {`);
  w(`  name: "${e.topic}";`);
  for (const f of [...e.topics, ...e.data]) w(`  ${f.key}: ${tsType(f.type, f.name)};`);
  w("}");
}
w(`export type OrgEvent = ${events.map((e) => `${e.name}Event`).join(" | ")};`);
w(`export type OrgEventName = OrgEvent["name"];`);
w();

w("// Functions");
w(`export type OrgFunctionName = ${functions.map((f) => `"${f.name}"`).join(" | ")};`);
w();

const j = (v) => JSON.stringify(v);
w("// Runtime tables");
w("export const TYPES: Readonly<Record<string, TypeSpec>> = Object.freeze({");
for (const s of structs)
  w(`  ${s.name}: ${j({ kind: "struct", name: s.name, fields: s.fields })},`);
for (const e of enums) w(`  ${e.name}: ${j({ kind: "enum", name: e.name, cases: e.cases })},`);
for (const u of unions) w(`  ${u.name}: ${j({ kind: "union", name: u.name, cases: u.cases })},`);
w("});");
w();
w("export const FUNCTIONS: Readonly<Record<OrgFunctionName, FunctionSpec>> = Object.freeze({");
for (const f of functions) w(`  ${f.name}: ${j(f)},`);
w("});");
w();
w("export const EVENTS: Readonly<Record<OrgEventName, EventSpec>> = Object.freeze({");
for (const e of events) w(`  ${e.topic}: ${j(e)},`);
w("});");
w();
w("export const ERRORS: readonly { name: ErrorName; value: number }[] = Object.freeze([");
for (const e of errors) w(`  { name: "${e.name}", value: ${e.value} },`);
w("]);");

const output = `${lines.join("\n")}\n`;
if (check) {
  let current = "";
  try {
    current = readFileSync(outPath, "utf8");
  } catch {
    current = "";
  }
  if (current !== output) {
    console.error("src/generated/org.ts is out of date. Run pnpm generate.");
    process.exit(1);
  }
  console.log("src/generated/org.ts matches spec/org.v1.json");
} else {
  writeFileSync(outPath, output);
  console.log(
    `wrote ${outPath}: ${structs.length} structs, ${enums.length} enums, ${functions.length} functions, ${events.length} events, ${errors.length} errors`,
  );
}
