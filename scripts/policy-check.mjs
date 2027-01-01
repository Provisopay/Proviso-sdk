#!/usr/bin/env node
/**
 * policy-check: enforce docs/Constraints.md section 2 and the "no secrets" rule.
 *
 * Usage: node scripts/policy-check.mjs [--root <dir>]
 *
 * Checks, in order:
 *   1. banned-package      package.json dependencies, devDependencies and optionalDependencies,
 *                          and every package in pnpm-lock.yaml, against the banned list below.
 *   2. git-dependency      dependency specs that point at Git, a URL tarball, or a file/link
 *                          outside the repository. `workspace:` specs are allowed.
 *   3. unpinned-version    dependency specs that are not one exact version (no ^ ~ > < * x,
 *                          no ranges, tags or empty strings). `workspace:` is allowed.
 *   4. secret scan         every file that `git ls-files` reports, for private key blocks,
 *                          Stellar secret seeds (checksum verified), GitHub, AWS, Slack and
 *                          OpenAI tokens, and JSON Web Tokens.
 *
 * Output names the file, line number and rule. It never prints the matched value.
 * Exit code 1 on any finding, 0 when clean, 2 when the checker itself cannot run.
 *
 * Indirect (lockfile-only) banned packages fail too. The constraint is about what ships,
 * and a banned package installed through another package ships all the same. The one
 * escape hatch is INDIRECT_ALLOWLIST below: a package listed there passes only while it is
 * pulled in exclusively by the named parent packages. It still fails as a direct dependency.
 *
 * Binary files (a NUL byte in the first 8 KB) and files over 2 MB are not scanned.
 * The secret patterns are assembled from pieces so this file never matches itself.
 *
 * Node built-ins only. No dependencies.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ---------------------------------------------------------------------------
// Banned packages (docs/Constraints.md section 2)
// ---------------------------------------------------------------------------

/** Exact package names that must never appear. */
export const BANNED_PACKAGES = new Set([
  // Old Stellar packages
  "stellar-sdk",
  "soroban-client",
  // Wrong chain
  "ethers",
  "web3",
  "viem",
  "wagmi",
  // Extra services
  "redis",
  "ioredis",
  "@redis/client",
  "kafkajs",
  "amqplib",
  // Other data layers
  "prisma",
  "@prisma/client",
  "typeorm",
  "sequelize",
  "knex",
  // Other server frameworks
  "express",
  // Other API styles
  "graphql",
  // Global state stores
  "redux",
  "@reduxjs/toolkit",
  "mobx",
  "zustand",
  "jotai",
  // Unneeded
  "axios",
  "moment",
  "lodash",
  // Other styling systems
  "bootstrap",
  "styled-components",
]);

/** Scopes where every package is banned. */
export const BANNED_SCOPES = ["@nestjs/", "@trpc/", "@mui/", "@chakra-ui/", "@emotion/"];

/**
 * Banned packages that may appear in the lockfile as indirect dependencies only.
 * Key: package name. Value: the parent packages allowed to depend on it, and why.
 * Every dependant found in the lockfile must be in `via`, otherwise the package fails.
 */
export const INDIRECT_ALLOWLIST = {
  axios: {
    via: ["@stellar/stellar-sdk"],
    reason:
      "@stellar/stellar-sdk is the required Stellar tool and depends on axios. " +
      "This repository never imports axios itself.",
  },
};

export function isBannedPackage(name) {
  if (BANNED_PACKAGES.has(name)) return true;
  return BANNED_SCOPES.some((scope) => name.startsWith(scope));
}

// ---------------------------------------------------------------------------
// Dependency specs
// ---------------------------------------------------------------------------

const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const GIT_PREFIXES = [
  "git+",
  "git:",
  "git@",
  "github:",
  "gitlab:",
  "bitbucket:",
  "gist:",
  "ssh:",
  "http:",
  "https:",
];

/** Classify one package.json spec. Returns a rule name or null when the spec is fine. */
export function classifySpec(spec) {
  if (typeof spec !== "string") return "unpinned-version";
  const value = spec.trim();
  if (value === "") return "unpinned-version";
  if (value.startsWith("workspace:")) return null;
  const lower = value.toLowerCase();
  if (GIT_PREFIXES.some((prefix) => lower.startsWith(prefix))) return "git-dependency";
  if (lower.startsWith("file:") || lower.startsWith("link:")) {
    const target = value.slice(5).trim().replace(/\\/g, "/");
    const outside =
      target === "" ||
      path.isAbsolute(target) ||
      /^[A-Za-z]:\//.test(target) ||
      target === ".." ||
      target.startsWith("../") ||
      target.includes("/../") ||
      target.endsWith("/..");
    return outside ? "git-dependency" : null;
  }
  // `npm:alias@1.2.3` aliases are judged by the version after the alias.
  let version = value;
  if (lower.startsWith("npm:")) {
    const at = value.indexOf("@", 5);
    version = at === -1 ? "" : value.slice(at + 1);
  }
  // `owner/repo` or `owner/repo#ref` shorthand means GitHub.
  if (/^[^@\s/]+\/[^\s/]+(?:#.*)?$/.test(version)) return "git-dependency";
  return EXACT_VERSION.test(version) ? null : "unpinned-version";
}

const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "optionalDependencies"];

// ---------------------------------------------------------------------------
// pnpm-lock.yaml (lockfile v9), read with a small indentation-based reader
// ---------------------------------------------------------------------------

function indentOf(line) {
  let n = 0;
  while (n < line.length && line[n] === " ") n += 1;
  return n;
}

function unquote(text) {
  const t = text.trim();
  if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) {
    return t.slice(1, -1);
  }
  return t;
}

/** `'@scope/name@1.2.3(peer@1.0.0)'` -> { name: '@scope/name', version: '1.2.3' } */
export function splitPackageKey(key) {
  let k = unquote(key);
  const paren = k.indexOf("(");
  if (paren !== -1) k = k.slice(0, paren);
  const at = k.indexOf("@", 1);
  if (at === -1) return { name: k, version: "" };
  return { name: k.slice(0, at), version: k.slice(at + 1) };
}

/**
 * Returns { importers, packages, dependants }.
 *   importers: [{ importer, field, name, specifier, version }]
 *   packages:  [{ name, version, key, line, resolution }]
 *   dependants: Map<name, Set<dependant name>> built from the snapshots section
 */
export function parseLockfile(text) {
  const lines = text.split(/\r?\n/);
  const importers = [];
  const packages = [];
  const dependants = new Map();

  let section = "";
  let importer = "";
  let field = "";
  let depName = "";
  let current = null;
  let snapshotName = "";
  let inSnapshotDeps = false;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    if (raw.trim() === "" || raw.trim().startsWith("#")) continue;
    const indent = indentOf(raw);
    const body = raw.trim();
    const colon = body.indexOf(":");
    const hasKey = body.endsWith(":");
    const key = hasKey ? body.slice(0, -1) : colon === -1 ? body : body.slice(0, colon);
    const value = hasKey ? "" : colon === -1 ? "" : body.slice(colon + 1).trim();

    if (indent === 0) {
      section = key;
      current = null;
      continue;
    }

    if (section === "importers") {
      if (indent === 2) {
        importer = unquote(key);
      } else if (indent === 4) {
        field = key;
      } else if (indent === 6) {
        depName = unquote(key);
      } else if (indent === 8 && DEPENDENCY_FIELDS.includes(field)) {
        let entry = importers.find(
          (e) => e.importer === importer && e.field === field && e.name === depName,
        );
        if (!entry) {
          entry = { importer, field, name: depName, specifier: "", version: "" };
          importers.push(entry);
        }
        if (key === "specifier") entry.specifier = unquote(value);
        if (key === "version") entry.version = unquote(value);
      }
      continue;
    }

    if (section === "packages") {
      if (indent === 2) {
        const { name, version } = splitPackageKey(key);
        current = { name, version, key: unquote(key), line: i + 1, resolution: "" };
        packages.push(current);
      } else if (indent === 4 && current && key === "resolution") {
        current.resolution = value;
      }
      continue;
    }

    if (section === "snapshots") {
      if (indent === 2) {
        snapshotName = splitPackageKey(key).name;
        inSnapshotDeps = false;
      } else if (indent === 4) {
        inSnapshotDeps = key === "dependencies" || key === "optionalDependencies";
      } else if (indent === 6 && inSnapshotDeps) {
        const child = unquote(key);
        if (!dependants.has(child)) dependants.set(child, new Set());
        dependants.get(child).add(snapshotName);
      }
    }
  }

  return { importers, packages, dependants };
}

function isGitResolution(resolution) {
  const r = resolution.toLowerCase();
  return (
    r.includes("type: git") ||
    r.includes("tarball:") ||
    r.includes("repo:") ||
    r.includes("commit:") ||
    r.includes("directory:")
  );
}

function isRegistryVersion(version) {
  return EXACT_VERSION.test(version);
}

// ---------------------------------------------------------------------------
// Stellar StrKey: base32 decode and CRC16-XModem, implemented inline
// ---------------------------------------------------------------------------

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const SEED_VERSION_BYTE = 18 << 3; // 'S' in StrKey

/** CRC-16/XMODEM: poly 0x1021, init 0, no reflection, no xorout. */
export function crc16XModem(bytes) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

export function base32Decode(text) {
  const out = [];
  let bits = 0;
  let acc = 0;
  for (const ch of text) {
    const v = BASE32.indexOf(ch);
    if (v === -1) return null;
    acc = (acc << 5) | v;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

export function base32Encode(bytes) {
  let out = "";
  let bits = 0;
  let acc = 0;
  for (const byte of bytes) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32[(acc >> bits) & 31];
    }
  }
  if (bits > 0) out += BASE32[(acc << (5 - bits)) & 31];
  return out;
}

/** True when `text` is a well-formed Stellar secret seed with a valid checksum. */
export function isStellarSecretSeed(text) {
  if (text.length !== 56 || text[0] !== "S") return false;
  const decoded = base32Decode(text);
  if (decoded?.length !== 35) return false;
  if (decoded[0] !== SEED_VERSION_BYTE) return false;
  const payload = decoded.subarray(0, 33);
  const expected = crc16XModem(payload);
  const actual = decoded[33] | (decoded[34] << 8);
  return expected === actual;
}

/** Build a StrKey secret seed from 32 raw bytes. Used by tests to plant a fake key. */
export function encodeStellarSecretSeed(rawBytes) {
  if (rawBytes.length !== 32) throw new Error("a seed needs 32 bytes");
  const payload = new Uint8Array(35);
  payload[0] = SEED_VERSION_BYTE;
  payload.set(rawBytes, 1);
  const crc = crc16XModem(payload.subarray(0, 33));
  payload[33] = crc & 0xff;
  payload[34] = (crc >> 8) & 0xff;
  return base32Encode(payload);
}

// ---------------------------------------------------------------------------
// Secret patterns, assembled from pieces so this file never matches itself
// ---------------------------------------------------------------------------

const ALNUM = "A-Za-z0-9";
const NOT_ALNUM_BEFORE = `(?<![${ALNUM}])`;
const NOT_ALNUM_AFTER = `(?![${ALNUM}])`;
const dashes = "-".repeat(5);

export const SECRET_RULES = [
  {
    rule: "private-key-block",
    pattern: new RegExp(`${dashes}BEGIN (?:[A-Z0-9]+ )*PRIVATE ${"KEY"}${dashes}`),
  },
  {
    rule: "stellar-secret-seed",
    pattern: new RegExp(`${NOT_ALNUM_BEFORE}S[A-Z2-7]{55}${NOT_ALNUM_AFTER}`, "g"),
    verify: isStellarSecretSeed,
  },
  {
    rule: "github-token",
    pattern: new RegExp(
      `${NOT_ALNUM_BEFORE}(?:gh[pousr]${"_"}[${ALNUM}]{36,255}|github${"_"}pat${"_"}[${ALNUM}_]{22,255})`,
    ),
  },
  {
    rule: "aws-access-key-id",
    pattern: new RegExp(`(?<![${ALNUM}/+=])(?:AK${"IA"}|AS${"IA"})[A-Z0-9]{16}(?![${ALNUM}/+=])`),
  },
  {
    rule: "slack-token",
    pattern: new RegExp(`${NOT_ALNUM_BEFORE}xox[abp]${"-"}[${ALNUM}-]{10,}`),
  },
  {
    rule: "openai-key",
    pattern: new RegExp(`${NOT_ALNUM_BEFORE}sk${"-"}[${ALNUM}_-]{20,}`),
  },
  {
    rule: "jwt",
    pattern: new RegExp(
      `${NOT_ALNUM_BEFORE}ey${"J"}[${ALNUM}_-]{10,}\\.ey${"J"}[${ALNUM}_-]{10,}\\.[${ALNUM}_-]{10,}`,
    ),
  },
];

/** Returns the rule names that fire on one line of text. */
export function scanLine(line) {
  const hits = [];
  for (const { rule, pattern, verify } of SECRET_RULES) {
    if (!pattern.global) {
      if (pattern.test(line)) hits.push(rule);
      continue;
    }
    pattern.lastIndex = 0;
    let m = pattern.exec(line);
    while (m) {
      if (!verify || verify(m[0])) {
        hits.push(rule);
        break;
      }
      m = pattern.exec(line);
    }
  }
  return hits;
}

const BINARY_PROBE_BYTES = 8 * 1024;
const MAX_SCAN_BYTES = 2 * 1024 * 1024;

export function looksBinary(buffer) {
  const probe = buffer.subarray(0, BINARY_PROBE_BYTES);
  return probe.includes(0);
}

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function listTrackedFiles(root) {
  const result = spawnSync("git", ["-C", root, "ls-files", "-z", "--cached"], {
    encoding: "buffer",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`git ls-files failed: ${result.stderr.toString("utf8").trim()}`);
  }
  return result.stdout
    .toString("utf8")
    .split("\0")
    .filter((f) => f !== "");
}

/** Run every check against `root`. Returns { findings, stats }. */
export function runPolicyCheck(root) {
  const findings = [];
  const add = (file, line, rule, detail) => findings.push({ file, line, rule, detail });

  // 1 + 2 + 3: package.json
  const pkgFile = path.join(root, "package.json");
  const pkg = readJson(pkgFile);
  let directCount = 0;
  const directNames = new Set();
  for (const field of DEPENDENCY_FIELDS) {
    const deps = pkg[field];
    if (!deps || typeof deps !== "object") continue;
    for (const [name, spec] of Object.entries(deps)) {
      directCount += 1;
      directNames.add(name);
      if (isBannedPackage(name)) add("package.json", 0, "banned-package", `${field}: ${name}`);
      const rule = classifySpec(spec);
      if (rule) add("package.json", 0, rule, `${field}: ${name}`);
    }
  }

  // 1 + 2 + 3: pnpm-lock.yaml
  const lockFile = path.join(root, "pnpm-lock.yaml");
  let lockPackages = 0;
  if (fs.existsSync(lockFile)) {
    const lock = parseLockfile(fs.readFileSync(lockFile, "utf8"));
    lockPackages = lock.packages.length;

    for (const entry of lock.importers) {
      const where = `${entry.importer} ${entry.field}: ${entry.name}`;
      if (isBannedPackage(entry.name)) add("pnpm-lock.yaml", 0, "banned-package", where);
      const rule = classifySpec(entry.specifier);
      if (rule) add("pnpm-lock.yaml", 0, rule, where);
      const v = entry.version.toLowerCase();
      if (v.includes("://") || v.startsWith("github.com/") || v.startsWith("file:")) {
        add("pnpm-lock.yaml", 0, "git-dependency", where);
      }
    }

    const seen = new Set();
    for (const p of lock.packages) {
      if (isBannedPackage(p.name) && !seen.has(p.name)) {
        seen.add(p.name);
        const allow = INDIRECT_ALLOWLIST[p.name];
        const parents = lock.dependants.get(p.name) ?? new Set();
        const onlyViaAllowed =
          allow && parents.size > 0 && [...parents].every((parent) => allow.via.includes(parent));
        if (directNames.has(p.name) || !onlyViaAllowed) {
          add("pnpm-lock.yaml", p.line, "banned-package", `indirect: ${p.name}`);
        }
      }
      if (!isRegistryVersion(p.version) || isGitResolution(p.resolution)) {
        add("pnpm-lock.yaml", p.line, "git-dependency", `package: ${p.name}`);
      }
    }
  }

  // 4: secrets in tracked files
  let scanned = 0;
  let skipped = 0;
  for (const rel of listTrackedFiles(root)) {
    const abs = path.join(root, rel);
    let stat;
    try {
      stat = fs.statSync(abs);
    } catch {
      continue; // deleted in the working tree
    }
    if (!stat.isFile() || stat.size > MAX_SCAN_BYTES) {
      skipped += 1;
      continue;
    }
    const buffer = fs.readFileSync(abs);
    if (looksBinary(buffer)) {
      skipped += 1;
      continue;
    }
    scanned += 1;
    const lines = buffer.toString("utf8").split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      for (const rule of scanLine(lines[i])) add(rel, i + 1, rule, "");
    }
  }

  return {
    findings,
    stats: { directCount, lockPackages, scanned, skipped },
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--root") {
      const value = argv[i + 1];
      if (!value) throw new Error("--root needs a directory");
      root = path.resolve(value);
      i += 1;
    } else {
      throw new Error(`unknown argument: ${argv[i]}`);
    }
  }
  return { root };
}

export function main(argv = process.argv.slice(2)) {
  let root;
  try {
    ({ root } = parseArgs(argv));
  } catch (err) {
    console.error(`policy-check: ${err.message}`);
    return 2;
  }

  let result;
  try {
    result = runPolicyCheck(root);
  } catch (err) {
    console.error(`policy-check: cannot run: ${err.message}`);
    return 2;
  }

  const { findings, stats } = result;
  for (const f of findings) {
    const where = f.line > 0 ? `${f.file}:${f.line}` : f.file;
    const detail = f.detail ? `  (${f.detail})` : "";
    console.log(`${where}  ${f.rule}${detail}`);
  }
  const summary =
    `${stats.directCount} direct dependencies, ${stats.lockPackages} lockfile packages, ` +
    `${stats.scanned} files scanned, ${stats.skipped} skipped`;
  if (findings.length > 0) {
    console.log(`policy-check: FAIL, ${findings.length} finding(s). ${summary}.`);
    return 1;
  }
  console.log(`policy-check: ok. ${summary}.`);
  return 0;
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  process.exitCode = main();
}
