/**
 * Tests for scripts/policy-check.mjs. Run with: node --test scripts/policy-check.test.mjs
 *
 * The repository's `pnpm test` (vitest) also picks this file up through its default glob, so
 * the suite registers with vitest when it runs inside a vitest worker and with node:test
 * otherwise. Assertions come from node:assert in both cases.
 *
 * Each test builds a small repository in a temporary directory (git init plus git add, so
 * `git ls-files` works) and runs the checker against it with --root. Planted secrets are
 * generated at run time, never written literally here, so this file stays clean itself.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  classifySpec,
  crc16XModem,
  encodeStellarSecretSeed,
  isStellarSecretSeed,
  parseLockfile,
} from "./policy-check.mjs";

const underVitest = Boolean(process.env.VITEST || process.env.VITEST_WORKER_ID);
const runner = underVitest ? await import("vitest") : await import("node:test");
const TEST_TIMEOUT_MS = 180_000;

function test(name, fn) {
  if (underVitest) runner.test(name, fn, TEST_TIMEOUT_MS);
  else runner.test(name, { timeout: TEST_TIMEOUT_MS }, fn);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, "policy-check.mjs");
const repoRoot = path.resolve(here, "..");

function git(cwd, ...args) {
  const r = spawnSync("git", ["-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")} failed: ${r.stderr}`);
}

function lockfileFor(deps, extraPackages = []) {
  const importerLines = Object.entries(deps)
    .map(([name, spec]) => `      ${name}:\n        specifier: ${spec}\n        version: ${spec}`)
    .join("\n");
  const names = [...Object.keys(deps).map((n) => `${n}@${deps[n]}`), ...extraPackages];
  const packageLines = names
    .map((key) => `  ${key}:\n    resolution: {integrity: sha512-placeholder}`)
    .join("\n\n");
  const snapshotLines = names.map((key) => `  ${key}: {}`).join("\n\n");
  return [
    "lockfileVersion: '9.0'",
    "",
    "settings:",
    "  autoInstallPeers: true",
    "  excludeLinksFromLockfile: false",
    "",
    "importers:",
    "",
    "  .:",
    "    dependencies:",
    importerLines,
    "",
    "packages:",
    "",
    packageLines,
    "",
    "snapshots:",
    "",
    snapshotLines,
    "",
  ].join("\n");
}

/**
 * Create a temporary repository. `options.deps` goes into package.json and the lockfile,
 * `options.lockExtra` adds lockfile-only packages, `options.files` adds tracked files.
 */
function makeFixture(options = {}) {
  const deps = options.deps ?? { "left-pad": "1.3.0" };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "policy-check-"));
  fs.writeFileSync(
    path.join(dir, "package.json"),
    `${JSON.stringify({ name: "fixture", private: true, dependencies: deps }, null, 2)}\n`,
  );
  fs.writeFileSync(path.join(dir, "pnpm-lock.yaml"), lockfileFor(deps, options.lockExtra));
  fs.mkdirSync(path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "src", "index.ts"), "export const answer = 42;\n");
  fs.writeFileSync(path.join(dir, "README.md"), "# fixture\n");
  for (const [rel, content] of Object.entries(options.files ?? {})) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  git(dir, "init", "-q");
  git(dir, "add", "-A");
  return dir;
}

function runCheck(root) {
  const r = spawnSync(process.execPath, [script, "--root", root], { encoding: "utf8" });
  return { status: r.status, output: `${r.stdout}${r.stderr}` };
}

function fakeSeed(fill) {
  return encodeStellarSecretSeed(Uint8Array.from({ length: 32 }, (_, i) => (fill + i) & 0xff));
}

test("CRC16-XModem matches the standard check value", () => {
  assert.equal(crc16XModem(Buffer.from("123456789")), 0x31c3);
});

test("a generated seed round-trips and a corrupted one does not", () => {
  const seed = fakeSeed(1);
  assert.equal(seed.length, 56);
  assert.equal(seed[0], "S");
  assert.equal(isStellarSecretSeed(seed), true);
  const last = seed.at(-1);
  const swapped = last === "A" ? "B" : "A";
  assert.equal(isStellarSecretSeed(`${seed.slice(0, 55)}${swapped}`), false);
});

test("spec classification", () => {
  assert.equal(classifySpec("1.2.3"), null);
  assert.equal(classifySpec("1.2.3-beta.1"), null);
  assert.equal(classifySpec("workspace:*"), null);
  assert.equal(classifySpec("npm:other@1.0.0"), null);
  assert.equal(classifySpec("file:./packages/local"), null);
  for (const bad of ["^1.2.3", "~1.2.3", ">=1.0.0", "1.x", "*", "latest", "", "1.0.0 - 2.0.0"]) {
    assert.equal(classifySpec(bad), "unpinned-version", bad);
  }
  for (const bad of [
    "github:user/repo",
    "user/repo#v1",
    "git+https://example.test/repo.git",
    "https://example.test/pkg.tgz",
    "file:../outside",
    "link:/abs/path",
  ]) {
    assert.equal(classifySpec(bad), "git-dependency", bad);
  }
});

test("lockfile reader sees importers, packages and dependants", () => {
  const lock = parseLockfile(lockfileFor({ "left-pad": "1.3.0" }, ["'@scope/pkg@2.0.0'"]));
  assert.deepEqual(lock.importers, [
    {
      importer: ".",
      field: "dependencies",
      name: "left-pad",
      specifier: "1.3.0",
      version: "1.3.0",
    },
  ]);
  assert.deepEqual(
    lock.packages.map((p) => [p.name, p.version]),
    [
      ["left-pad", "1.3.0"],
      ["@scope/pkg", "2.0.0"],
    ],
  );
  const real = parseLockfile(fs.readFileSync(path.join(repoRoot, "pnpm-lock.yaml"), "utf8"));
  assert.ok(real.packages.length > 0);
  assert.ok(real.importers.some((e) => e.name === "@stellar/stellar-sdk"));
});

test("exits 0 on a clean fixture", () => {
  const { status, output } = runCheck(makeFixture());
  assert.equal(status, 0, output);
  assert.match(output, /policy-check: ok/);
});

test("exits 0 on the real repository root", () => {
  const { status, output } = runCheck(repoRoot);
  assert.equal(status, 0, output);
  assert.match(output, /policy-check: ok/);
});

test("fails on a planted banned package", () => {
  const { status, output } = runCheck(
    makeFixture({ deps: { "left-pad": "1.3.0", axios: "1.0.0" } }),
  );
  assert.equal(status, 1, output);
  assert.match(output, /package\.json {2}banned-package {2}\(dependencies: axios\)/);
  assert.match(output, /pnpm-lock\.yaml:\d+ {2}banned-package {2}\(indirect: axios\)/);
});

test("fails on a banned package that is only in the lockfile", () => {
  const { status, output } = runCheck(makeFixture({ lockExtra: ["lodash@4.17.21"] }));
  assert.equal(status, 1, output);
  assert.match(output, /pnpm-lock\.yaml:\d+ {2}banned-package {2}\(indirect: lodash\)/);
});

test("fails on a Git dependency", () => {
  const { status, output } = runCheck(
    makeFixture({ deps: { "left-pad": "github:stevemao/left-pad" } }),
  );
  assert.equal(status, 1, output);
  assert.match(output, /package\.json {2}git-dependency {2}\(dependencies: left-pad\)/);
});

test("fails on an unpinned version", () => {
  const { status, output } = runCheck(makeFixture({ deps: { "left-pad": "^1.3.0" } }));
  assert.equal(status, 1, output);
  assert.match(output, /package\.json {2}unpinned-version {2}\(dependencies: left-pad\)/);
});

test("fails on a fake Stellar secret key and never prints it", () => {
  const seed = fakeSeed(9);
  const { status, output } = runCheck(
    makeFixture({ files: { "src/config.ts": `export const a = 1;\nconst s = "${seed}";\n` } }),
  );
  assert.equal(status, 1, output);
  assert.match(output, /src\/config\.ts:2 {2}stellar-secret-seed/);
  assert.equal(output.includes(seed), false);
  assert.equal(output.includes(seed.slice(1, 20)), false);
});

test("ignores text that only looks like a Stellar key", () => {
  const seed = fakeSeed(3);
  const last = seed.at(-1);
  const broken = `${seed.slice(0, 55)}${last === "A" ? "B" : "A"}`;
  const { status, output } = runCheck(
    makeFixture({ files: { "notes.txt": `looks like a key: ${broken}\n` } }),
  );
  assert.equal(status, 0, output);
});

test("fails on a private key block and common tokens, naming only the rule", () => {
  const dashes = "-".repeat(5);
  const block = `${dashes}BEGIN RSA PRIVATE ${"KEY"}${dashes}`;
  const ghp = `gh${"p_"}${"a".repeat(36)}`;
  const aws = `AK${"IA"}${"ABCDEFGHIJKLMNOP"}`;
  const slack = `xox${"b-"}${"1234567890-abcdefghij"}`;
  const openai = `sk${"-"}${"proj".concat("-", "Z".repeat(24))}`;
  const jwt = `ey${"J"}${"a".repeat(12)}.ey${"J"}${"b".repeat(12)}.${"c".repeat(12)}`;
  const { status, output } = runCheck(
    makeFixture({
      files: {
        "key.txt": `${block}\nMIIB\n`,
        "tokens.txt": `${ghp}\n${aws}\n${slack}\n${openai}\n${jwt}\n`,
      },
    }),
  );
  assert.equal(status, 1, output);
  assert.match(output, /key\.txt:1 {2}private-key-block/);
  assert.match(output, /tokens\.txt:1 {2}github-token/);
  assert.match(output, /tokens\.txt:2 {2}aws-access-key-id/);
  assert.match(output, /tokens\.txt:3 {2}slack-token/);
  assert.match(output, /tokens\.txt:4 {2}openai-key/);
  assert.match(output, /tokens\.txt:5 {2}jwt/);
  for (const secret of [ghp, aws, slack, openai, jwt]) {
    assert.equal(output.includes(secret), false);
  }
});

test("skips binary files", () => {
  const seed = fakeSeed(5);
  const binary = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00]), Buffer.from(seed)]);
  const { status, output } = runCheck(makeFixture({ files: { "img.png": binary } }));
  assert.equal(status, 0, output);
  assert.match(output, /1 skipped/);
});

test("exits 2 when the root is not a repository", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "policy-check-empty-"));
  const { status, output } = runCheck(dir);
  assert.equal(status, 2, output);
});
