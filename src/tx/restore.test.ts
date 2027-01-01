import {
  Account,
  Keypair,
  Networks,
  rpc,
  type Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  buildRestoreTx,
  estimateRestore,
  needsRestore,
  type RestoreEstimate,
  type RestoreInput,
  restoreIfNeeded,
} from "./restore.ts";

// Fixtures are raw JSON in the shape @stellar/stellar-sdk 17.5.0 returns from
// simulateTransaction, parsed with the installed SDK's own parser, so a change in the SDK's
// response format fails these tests instead of silently passing.
const SDK_VERSION = "17.5.0";
const SOURCE = Keypair.random().publicKey();
const CONTRACT = "CA3D5KRYM6CB7OWQ6TWYRR3Z4T7GNZLKERYNZGGA5SOAOPIFY6YQGAXE";

function footprint(readWrite: xdr.LedgerKey[], resourceFee: bigint): string {
  return new xdr.SorobanTransactionData({
    ext: xdr.SorobanTransactionDataExt.v0(),
    resources: new xdr.SorobanResources({
      footprint: new xdr.LedgerFootprint({ readOnly: [], readWrite }),
      instructions: 0,
      diskReadBytes: 0,
      writeBytes: 0,
    }),
    resourceFee,
  }).toXdr("base64");
}

const contractKey = xdr.LedgerKey.contractData(
  new xdr.LedgerKeyContractData({
    contract: xdr.ScAddress.scAddressTypeContract(
      new xdr.ContractId(Keypair.random().rawPublicKey()),
    ),
    key: xdr.ScVal.scvLedgerKeyContractInstance(),
    durability: xdr.ContractDataDurability.persistent,
  }),
);

const rawSuccess: rpc.Api.RawSimulateTransactionResponse = {
  id: "1",
  latestLedger: 500,
  transactionData: footprint([], 1000n),
  minResourceFee: "1000",
  results: [{ auth: [], xdr: xdr.ScVal.scvU32(7).toXdr("base64") }],
};

const rawRestore: rpc.Api.RawSimulateTransactionResponse = {
  ...rawSuccess,
  restorePreamble: {
    minResourceFee: "2500",
    transactionData: footprint([contractKey, contractKey], 2500n),
  },
};

const rawError: rpc.Api.RawSimulateTransactionResponse = {
  id: "1",
  latestLedger: 500,
  error: "HostError: Error(Contract, #61)",
};

const parse = rpc.parseRawSimulation;

function harness(
  simulations: rpc.Api.RawSimulateTransactionResponse[],
  opts: {
    answer?: boolean;
    confirm?: "Confirmed" | "Failed" | "Unknown" | "Cancelled";
  } = {},
) {
  const log: string[] = [];
  let signed: string | undefined;
  let estimate: RestoreEstimate | undefined;
  let simulations_ = [...simulations];
  const input: RestoreInput = {
    rpc: { getAccount: (a) => Promise.resolve(new Account(a, "5")) },
    networkPassphrase: Networks.TESTNET,
    source: SOURCE,
    simulate: () => {
      log.push("simulate");
      const next = simulations_.shift();
      if (next === undefined) throw new Error("no more simulations");
      return Promise.resolve(parse(next));
    },
    askUser: (e) => {
      log.push("ask");
      estimate = e;
      return Promise.resolve(opts.answer ?? true);
    },
    sign: (unsigned) => {
      log.push("sign");
      const tx = TransactionBuilder.fromXDR(unsigned, Networks.TESTNET) as Transaction;
      expect(tx.signatures).toHaveLength(0);
      signed = `${unsigned}#signed`;
      return Promise.resolve(signed);
    },
    confirm: (xdrText) => {
      log.push("confirm");
      expect(xdrText).toBe(signed);
      return Promise.resolve(opts.confirm ?? "Confirmed");
    },
  };
  return {
    input,
    log,
    get estimate() {
      return estimate;
    },
    reset: () => {
      simulations_ = [...simulations];
    },
  };
}

describe("needsRestore and estimateRestore (SDK fixtures)", () => {
  it(`parses fixtures with @stellar/stellar-sdk ${SDK_VERSION}`, () => {
    expect(needsRestore(parse(rawSuccess))).toBe(false);
    expect(needsRestore(parse(rawRestore))).toBe(true);
    expect(rpc.Api.isSimulationError(parse(rawError))).toBe(true);
  });

  it("estimates the fee and the number of entries", () => {
    const sim = parse(rawRestore);
    if (!needsRestore(sim)) throw new Error("fixture must need restore");
    expect(estimateRestore(sim)).toEqual({ resourceFee: 2500n, inclusionFee: 100n, entries: 2 });
    expect(estimateRestore(sim, "250").inclusionFee).toBe(250n);
  });
});

describe("restoreIfNeeded", () => {
  it("returns the simulation untouched when nothing needs restoring", async () => {
    const h = harness([rawSuccess]);
    const result = await restoreIfNeeded(h.input);
    expect(result.outcome).toBe("not-needed");
    expect(h.log).toEqual(["simulate"]);
  });

  it("passes a plain contract error through without asking", async () => {
    const h = harness([rawError]);
    const result = await restoreIfNeeded(h.input);
    expect(result.outcome).toBe("simulation-failed");
    expect(h.log).toEqual(["simulate"]);
  });

  it("asks with the cost and builds nothing when the person says no", async () => {
    const h = harness([rawRestore], { answer: false });
    const result = await restoreIfNeeded(h.input);
    expect(result).toEqual({
      outcome: "declined",
      estimate: { resourceFee: 2500n, inclusionFee: 100n, entries: 2 },
    });
    expect(h.log).toEqual(["simulate", "ask"]);
  });

  it("restores once, then simulates the action again from scratch", async () => {
    const h = harness([rawRestore, rawSuccess]);
    const result = await restoreIfNeeded(h.input);
    expect(result.outcome).toBe("restored");
    expect(h.log).toEqual(["simulate", "ask", "sign", "confirm", "simulate"]);
    if (result.outcome === "restored") {
      expect(rpc.Api.isSimulationSuccess(result.simulation)).toBe(true);
      expect(needsRestore(result.simulation)).toBe(false);
    }
  });

  it("stops after one restore when the second simulation still needs one", async () => {
    const h = harness([rawRestore, rawRestore]);
    const result = await restoreIfNeeded(h.input);
    expect(result.outcome).toBe("still-needs-restore");
    expect(h.log.filter((s) => s === "sign")).toHaveLength(1);
    expect(h.log.filter((s) => s === "simulate")).toHaveLength(2);
  });

  it("reports when the action fails after a confirmed restore", async () => {
    const h = harness([rawRestore, rawError]);
    const result = await restoreIfNeeded(h.input);
    expect(result.outcome).toBe("action-failed-after-restore");
  });

  it("stops and does not repeat when the restore result is unknown", async () => {
    const h = harness([rawRestore, rawSuccess], { confirm: "Unknown" });
    const result = await restoreIfNeeded(h.input);
    expect(result.outcome).toBe("restore-unknown");
    expect(result.outcome === "restore-unknown" && result.restoreXdr.endsWith("#signed")).toBe(
      true,
    );
    expect(h.log).toEqual(["simulate", "ask", "sign", "confirm"]);
  });

  it("reports a failed or cancelled restore without simulating again", async () => {
    expect(
      (await restoreIfNeeded(harness([rawRestore, rawSuccess], { confirm: "Failed" }).input))
        .outcome,
    ).toBe("restore-failed");
    const h = harness([rawRestore, rawSuccess], { confirm: "Cancelled" });
    expect((await restoreIfNeeded(h.input)).outcome).toBe("cancelled");
    expect(h.log).toEqual(["simulate", "ask", "sign", "confirm"]);
  });

  it("requires an explicit network passphrase", async () => {
    const h = harness([rawSuccess]);
    await expect(restoreIfNeeded({ ...h.input, networkPassphrase: "" })).rejects.toThrow(
      /networkPassphrase/,
    );
  });
});

describe("buildRestoreTx", () => {
  // Regression: the Stellar SDK adds the resource fee itself, so adding it here as well made
  // the person sign for more than they were shown.
  it.each([
    ["matches", 2500n],
    ["is missing", 0n],
    ["is higher", 9000n],
  ])("signs exactly the fee that was shown when the data's own fee %s", (_name, dataFee) => {
    const sim = parse({
      ...rawSuccess,
      restorePreamble: {
        minResourceFee: "2500",
        transactionData: footprint([contractKey], dataFee),
      },
    });
    if (!needsRestore(sim)) throw new Error("fixture must need restore");
    const shown = estimateRestore(sim, "250");
    const tx = buildRestoreTx(new Account(SOURCE, "5"), sim, Networks.TESTNET, { fee: "250" });
    expect(BigInt(tx.fee)).toBe(shown.resourceFee + shown.inclusionFee);
    const envelope = tx.toEnvelope();
    if (envelope.type !== "envelopeTypeTx") throw new Error("unexpected envelope");
    const ext = envelope.value.tx.ext;
    expect(ext.type === "sorobanData" && ext.value.resourceFee).toBe(shown.resourceFee);
    // The simulation the caller holds is left as it was.
    expect(sim.restorePreamble.transactionData.build().resourceFee).toBe(dataFee);
  });

  it("builds an unsigned restoreFootprint transaction with the preamble's footprint and fee", () => {
    const sim = parse(rawRestore);
    if (!needsRestore(sim)) throw new Error("fixture must need restore");
    const tx = buildRestoreTx(new Account(SOURCE, "5"), sim, Networks.TESTNET, { timeoutSecs: 60 });
    expect(tx.signatures).toHaveLength(0);
    expect(tx.operations).toHaveLength(1);
    expect(tx.operations[0]?.type).toBe("restoreFootprint");
    expect(tx.fee).toBe("2600");
    expect(tx.source).toBe(SOURCE);
    expect(tx.sequence).toBe("6");
    const envelope = tx.toEnvelope();
    expect(envelope.type).toBe("envelopeTypeTx");
    if (envelope.type === "envelopeTypeTx") {
      const ext = envelope.value.tx.ext;
      expect(ext.type).toBe("sorobanData");
      if (ext.type === "sorobanData") {
        expect(ext.value.resources.footprint.readWrite).toHaveLength(2);
      }
    }
    expect(CONTRACT.length).toBe(56);
  });
});
