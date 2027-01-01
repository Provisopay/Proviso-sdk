import {
  Account,
  Keypair,
  Networks,
  nativeToScVal,
  type rpc,
  SorobanDataBuilder,
  type Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  AccountNotFoundError,
  BuildInputError,
  buildAndSimulate,
  ContractSimulationError,
  contractErrorCode,
  RestoreNeededError,
  RpcError,
} from "./build.ts";

const CONTRACT = "CA3D5KRYM6CB7OWQ6TWYRR3Z4T7GNZLKERYNZGGA5SOAOPIFY6YQGAXE";
const SOURCE = Keypair.random().publicKey();
const SECRET = Keypair.random().secret();

type Sim = rpc.Api.SimulateTransactionResponse;

function success(retval?: xdr.ScVal): rpc.Api.SimulateTransactionSuccessResponse {
  const base = {
    _parsed: true,
    id: "1",
    latestLedger: 1234,
    events: [],
    transactionData: new SorobanDataBuilder(),
    minResourceFee: "54321",
  };
  return retval === undefined ? base : { ...base, result: { auth: [], retval } };
}

function fakeRpc(opts: { account?: "missing" | "down"; simulate?: Sim | "down" | "slow" }) {
  const calls: string[] = [];
  let lastTx: Transaction | undefined;
  return {
    calls,
    get lastTx() {
      return lastTx;
    },
    getAccount: (address: string) => {
      calls.push("getAccount");
      if (opts.account === "missing")
        return Promise.reject(new Error(`Account not found: ${address}`));
      if (opts.account === "down") return Promise.reject(new Error("fetch failed"));
      return Promise.resolve(new Account(address, "100"));
    },
    simulateTransaction: (tx: Transaction) => {
      calls.push("simulateTransaction");
      lastTx = tx;
      if (opts.simulate === "down") return Promise.reject(new Error("ECONNREFUSED"));
      if (opts.simulate === "slow") return new Promise<Sim>(() => {});
      return Promise.resolve(opts.simulate ?? success());
    },
  };
}

const args = [nativeToScVal(7, { type: "u32" })];
const input = (r: ReturnType<typeof fakeRpc>) => ({
  rpc: r,
  networkPassphrase: Networks.TESTNET,
  contract: CONTRACT,
  method: "get_budget",
  args,
  source: SOURCE,
});

describe("buildAndSimulate", () => {
  it("returns an unsigned transaction with the decoded prediction", async () => {
    const r = fakeRpc({ simulate: success(nativeToScVal(42n, { type: "i128" })) });
    const built = await buildAndSimulate(input(r));
    expect(r.calls).toEqual(["getAccount", "simulateTransaction"]);
    expect(built.simulated.returnValue).toBe(42n);
    expect(built.simulated.minResourceFee).toBe(54321n);
    expect(built.simulated.latestLedger).toBe(1234);
    expect(built.networkPassphrase).toBe(Networks.TESTNET);
    const tx = TransactionBuilder.fromXDR(built.xdr, Networks.TESTNET) as Transaction;
    expect(tx.signatures).toHaveLength(0);
    expect(tx.source).toBe(SOURCE);
    expect(tx.operations).toHaveLength(1);
    expect(tx.operations[0]?.type).toBe("invokeHostFunction");
    expect(tx.timeBounds?.maxTime).not.toBe("0");
    expect(r.lastTx?.networkPassphrase).toBe(Networks.TESTNET);
  });

  it("gives undefined for a simulation with no return value", async () => {
    const built = await buildAndSimulate(input(fakeRpc({ simulate: success() })));
    expect(built.simulated.returnValue).toBeUndefined();
    expect(built.simulated.rawReturnValue).toBeUndefined();
    const voidBuilt = await buildAndSimulate(
      input(fakeRpc({ simulate: success(xdr.ScVal.scvVoid()) })),
    );
    expect(voidBuilt.simulated.returnValue).toBeUndefined();
  });

  it("keeps contract errors separate and extracts the number", async () => {
    const error: Sim = {
      _parsed: true,
      id: "1",
      latestLedger: 1,
      events: [],
      error: "HostError: Error(Contract, #42)\n\nEvent log (newest first): ...",
    };
    await expect(buildAndSimulate(input(fakeRpc({ simulate: error })))).rejects.toMatchObject({
      name: "ContractSimulationError",
      code: 42,
    });
    const other: Sim = { ...error, error: "HostError: Error(WasmVm, InvalidAction)" };
    const thrown = await buildAndSimulate(input(fakeRpc({ simulate: other }))).catch(
      (e: unknown) => e,
    );
    expect(thrown).toBeInstanceOf(ContractSimulationError);
    expect((thrown as ContractSimulationError).code).toBeUndefined();
  });

  it("keeps RPC failures separate", async () => {
    await expect(buildAndSimulate(input(fakeRpc({ simulate: "down" })))).rejects.toBeInstanceOf(
      RpcError,
    );
    await expect(buildAndSimulate(input(fakeRpc({ account: "down" })))).rejects.toBeInstanceOf(
      RpcError,
    );
  });

  it("reports a missing source account", async () => {
    await expect(buildAndSimulate(input(fakeRpc({ account: "missing" })))).rejects.toBeInstanceOf(
      AccountNotFoundError,
    );
  });

  it("reports that entries need restoring instead of returning a transaction", async () => {
    const restore: rpc.Api.SimulateTransactionRestoreResponse = {
      ...success(xdr.ScVal.scvVoid()),
      result: { auth: [], retval: xdr.ScVal.scvVoid() },
      restorePreamble: { minResourceFee: "999", transactionData: new SorobanDataBuilder() },
    };
    const thrown = await buildAndSimulate(input(fakeRpc({ simulate: restore }))).catch(
      (e: unknown) => e,
    );
    expect(thrown).toBeInstanceOf(RestoreNeededError);
    expect((thrown as RestoreNeededError).simulation.restorePreamble.minResourceFee).toBe("999");
  });

  it("does not resolve while the RPC server is silent", async () => {
    const r = fakeRpc({ simulate: "slow" });
    const pending = buildAndSimulate(input(r));
    const winner = await Promise.race([
      pending.then(() => "resolved"),
      new Promise<string>((resolve) => setTimeout(() => resolve("still waiting"), 50)),
    ]);
    expect(winner).toBe("still waiting");
    expect(r.calls).toEqual(["getAccount", "simulateTransaction"]);
  });

  it("refuses a secret key as the source before touching the network", async () => {
    const r = fakeRpc({});
    await expect(buildAndSimulate({ ...input(r), source: SECRET })).rejects.toThrow(
      /never a secret key/,
    );
    expect(r.calls).toEqual([]);
  });

  it("requires an explicit network passphrase and valid addresses", async () => {
    const r = fakeRpc({});
    const bad: Partial<Record<keyof ReturnType<typeof input>, unknown>>[] = [
      { networkPassphrase: "" },
      { networkPassphrase: "   " },
      { contract: SOURCE },
      { source: CONTRACT },
      { method: "Get Budget" },
      { args: "x" as unknown as xdr.ScVal[] },
    ];
    for (const change of bad) {
      await expect(
        buildAndSimulate({ ...input(r), ...change } as ReturnType<typeof input>),
      ).rejects.toBeInstanceOf(BuildInputError);
    }
    expect(r.calls).toEqual([]);
  });
});

describe("contractErrorCode", () => {
  it("reads the number from the RPC error text", () => {
    expect(contractErrorCode("HostError: Error(Contract, #65)")).toBe(65);
    expect(contractErrorCode("Error(Budget, ExceededLimit)")).toBeUndefined();
    expect(contractErrorCode("")).toBeUndefined();
  });
});
