import {
  Account,
  Keypair,
  Networks,
  type rpc,
  SorobanDataBuilder,
  type Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { ProvisoError } from "../errors/index.ts";
import { ERROR_NAMES, FUNCTIONS, type OrgFunctionName } from "../generated/org.ts";
import { BuildInputError, RestoreNeededError, RpcError, type SimulationRpc } from "../tx/build.ts";
import type { PoInput } from "../types.ts";
import {
  type ActionOptions,
  type Actions,
  buildCall,
  contractErrorSource,
  createActions,
  ForeignContractError,
} from "./actions.ts";
import { decode, encode } from "./codec.ts";

const ORG = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOLZM";
const caller = Keypair.random().publicKey();
const other = Keypair.random().publicKey();
const HASH = "02".repeat(32);
const I128_MAX = (1n << 127n) - 1n;

interface Seen {
  method: string;
  args: xdr.ScVal[];
  source: string;
}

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

/** A fake RPC that records the call and answers with a canned simulation. */
function fakeRpc(answer: {
  retval?: xdr.ScVal;
  error?: string;
  restore?: boolean;
  down?: boolean;
}) {
  const seen: Seen[] = [];
  const rpcFake: SimulationRpc = {
    async getAccount(address) {
      if (answer.down) throw new Error("connect ECONNREFUSED");
      return new Account(address, "100");
    },
    async simulateTransaction(tx: Transaction) {
      const op = tx.operations[0];
      if (op?.type !== "invokeHostFunction") throw new Error("not a contract call");
      const invoke = op.func;
      if (invoke.type !== "hostFunctionTypeInvokeContract") throw new Error("not an invoke");
      const call = invoke.invokeContract;
      seen.push({ method: call.functionName.toString(), args: call.args, source: tx.source });
      if (answer.error !== undefined) {
        return { _parsed: true, id: "1", latestLedger: 1, error: answer.error, events: [] };
      }
      if (answer.restore) {
        return {
          ...success(),
          restorePreamble: { minResourceFee: "50", transactionData: new SorobanDataBuilder() },
        };
      }
      return success(answer.retval);
    },
  };
  return { rpc: rpcFake, seen };
}

function options(r: SimulationRpc, extra: Partial<ActionOptions> = {}): ActionOptions {
  return { rpc: r, networkPassphrase: Networks.TESTNET, contract: ORG, ...extra };
}

const input: PoInput = {
  budgetId: 1,
  receiver: other,
  seller: other,
  arbiter: other,
  lines: [{ quantity: 10n, unitPrice: 50n }],
  approvalExpiresAt: 1_767_830_400,
  deliveryDeadline: 1_769_817_600,
  metadataHash: HASH,
};

describe("actions build unsigned transactions", () => {
  it("submit_po returns the predicted order number and an unsigned envelope", async () => {
    const { rpc: r, seen } = fakeRpc({ retval: xdr.ScVal.scvU64(7n) });
    const handle = await createActions(options(r)).submitPo(caller, input);
    expect(handle.simulated).toBe(7n);
    const tx = TransactionBuilder.fromXDR(handle.xdr, Networks.TESTNET);
    expect(tx.signatures).toHaveLength(0);
    expect(seen[0]?.method).toBe("submit_po");
    expect(seen[0]?.source).toBe(caller);
    expect(seen[0]?.args).toHaveLength(2);
    expect(decode({ udt: "PoInput" }, seen[0]?.args[1] as xdr.ScVal)).toEqual(input);
  });

  it("encodes amounts at the i128 limit exactly", async () => {
    const { rpc: r, seen } = fakeRpc({});
    await createActions(options(r)).deposit(caller, I128_MAX);
    expect(decode("i128", seen[0]?.args[1] as xdr.ScVal)).toBe(I128_MAX);
    await expect(createActions(options(r)).deposit(caller, I128_MAX + 1n)).rejects.toBeInstanceOf(
      BuildInputError,
    );
    await expect(createActions(options(r)).deposit(caller, 5 as never)).rejects.toThrow(
      /amounts must be bigint/,
    );
  });

  it("encodes role names as the contract's bits", async () => {
    const { rpc: r, seen } = fakeRpc({});
    await createActions(options(r)).setMember(caller, other, ["finance", "admin", "finance"]);
    expect(decode("u32", seen[0]?.args[2] as xdr.ScVal)).toBe(3);
  });

  it("a contract error during simulation is a ProvisoError with the number and text", async () => {
    const { rpc: r } = fakeRpc({ error: "HostError: Error(Contract, #42)\nEvent log..." });
    let caught: unknown;
    try {
      await createActions(options(r)).approvePo(caller, 1n);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ProvisoError);
    expect((caught as ProvisoError).code).toBe(42);
    expect((caught as ProvisoError).message).toMatch(/not have enough available money/);
    expect((caught as ProvisoError).nextStep).toMatch(/Finance/);
  });

  it("an error raised by the token contract is not shown as an org error", async () => {
    const token = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
    const detail = `HostError: Error(Contract, #13)\n\nEvent log (newest first):\n   0: [Diagnostic Event] contract:${token}, topics:[error, Error(Contract, #13)], data:["trustline entry is missing for account"]`;
    const { rpc: r } = fakeRpc({ error: detail });
    let caught: unknown;
    try {
      await createActions(options(r)).reviewDelivery(caller, 1n, [8n], "07".repeat(32));
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ForeignContractError);
    expect((caught as ForeignContractError).code).toBe(13);
    expect((caught as ForeignContractError).contract).toBe(token);
    expect((caught as ForeignContractError).nextStep).toMatch(/trustline/);
    expect(contractErrorSource(detail)).toBe(token);

    // Same number raised by the org contract itself: the org's own text.
    const own = `HostError: Error(Contract, #2)\n   0: [Diagnostic Event] contract:${ORG}, topics:[error, Error(Contract, #2)], data:[]`;
    await expect(
      createActions(options(fakeRpc({ error: own }).rpc)).approvePo(caller, 1n),
    ).rejects.toMatchObject({ name: "ProvisoError", code: 2 });

    // A number the org contract does not define, with no diagnostic: still not an org error.
    await expect(
      createActions(options(fakeRpc({ error: "HostError: Error(Contract, #10)" }).rpc)).deposit(
        caller,
        5n,
      ),
    ).rejects.toBeInstanceOf(ForeignContractError);
  });

  it("a token error keeps its own meaning when the org contract uses the same number", async () => {
    const token = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
    // The Stellar asset contract numbers its errors 1 to 13.
    const shared = Object.keys(ERROR_NAMES)
      .map(Number)
      .filter((code) => code <= 13);
    expect(shared.length).toBeGreaterThan(0);
    for (const code of shared) {
      const from = (contract: string) =>
        `HostError: Error(Contract, #${code})\n   0: [Diagnostic Event] contract:${contract}, topics:[error, Error(Contract, #${code})], data:[]`;
      const call = (error: string) =>
        createActions(options(fakeRpc({ error }).rpc)).deposit(caller, 5n);
      await expect(call(from(token)), `token #${code}`).rejects.toMatchObject({
        name: "ForeignContractError",
        code,
        contract: token,
      });
      await expect(call(from(ORG)), `org #${code}`).rejects.toMatchObject({
        name: "ProvisoError",
        code,
      });
    }
  });

  it("other simulation outcomes pass through unchanged", async () => {
    await expect(
      createActions(options(fakeRpc({ restore: true }).rpc)).approvePo(caller, 1n),
    ).rejects.toBeInstanceOf(RestoreNeededError);
    await expect(
      createActions(options(fakeRpc({ down: true }).rpc)).approvePo(caller, 1n),
    ).rejects.toBeInstanceOf(RpcError);
    await expect(
      createActions(
        options(fakeRpc({ error: "HostError: Error(WasmVm, InvalidAction)" }).rpc),
      ).approvePo(caller, 1n),
    ).rejects.toMatchObject({ name: "ContractSimulationError" });
  });

  it("a call that names no caller needs a source account", async () => {
    const { rpc: r, seen } = fakeRpc({ retval: encode("i128", 0n) });
    await expect(createActions(options(r)).reconcile()).rejects.toThrow(/source account/);
    const handle = await createActions(options(r, { source: caller })).reconcile();
    expect(handle.simulated).toBe(0n);
    expect(seen[0]?.args).toHaveLength(0);
  });

  it("a missing return value is an error, not undefined", async () => {
    await expect(createActions(options(fakeRpc({}).rpc)).submitPo(caller, input)).rejects.toThrow(
      /returned no value/,
    );
    const { rpc: r } = fakeRpc({});
    await expect(createActions(options(r)).approvePo(caller, 1n)).resolves.toMatchObject({
      simulated: undefined,
    });
  });
});

describe("argument order follows the spec", () => {
  it("every action passes its arguments in the spec's order, by name", async () => {
    const outputs: Record<string, xdr.ScVal> = {
      u32: xdr.ScVal.scvU32(1),
      u64: xdr.ScVal.scvU64(1n),
      i128: encode("i128", 1n),
    };
    let current: OrgFunctionName = "reconcile";
    const seen: Seen[] = [];
    const r: SimulationRpc = {
      getAccount: (a) => fakeRpc({}).rpc.getAccount(a),
      async simulateTransaction(tx) {
        const output = FUNCTIONS[current].output;
        const retval = typeof output === "string" ? outputs[output] : undefined;
        const fake = fakeRpc(retval === undefined ? {} : { retval });
        const answer = await fake.rpc.simulateTransaction(tx);
        seen.push(...fake.seen);
        return answer;
      },
    };
    const actions = createActions(options(r, { source: caller }));
    const sampleFor = (type: unknown, name: string): unknown => {
      if (type === "address") return other;
      if (type === "u64") return /Secs$|deadline/.test(name) ? 1_000 : 5n;
      if (type === "u32") return 2;
      if (type === "i128") return 9n;
      if (type === "bool") return true;
      if (typeof type === "object" && type !== null && "bytesN" in type) return HASH;
      if (typeof type === "object" && type !== null && "vec" in type)
        return type.vec === "u64" ? [1n, 2n] : [{ maxAmount: 10n, approvals: 1 }];
      if (typeof type === "object" && type !== null && "udt" in type) return input;
      throw new Error(String(type));
    };
    const methodOf: Record<keyof Actions, OrgFunctionName> = {
      deposit: "deposit",
      requestWithdrawal: "request_withdrawal",
      approveWithdrawal: "approve_withdrawal",
      reconcile: "reconcile",
      createBudget: "create_budget",
      allocate: "allocate",
      deallocate: "deallocate",
      setBudgetActive: "set_budget_active",
      setMember: "set_member",
      setConfig: "set_config",
      setFrozen: "set_frozen",
      submitPo: "submit_po",
      approvePo: "approve_po",
      rejectPo: "reject_po",
      cancelPo: "cancel_po",
      acknowledgePo: "acknowledge_po",
      declinePo: "decline_po",
      extendDeadline: "extend_deadline",
      setPayout: "set_payout",
      closePo: "close_po",
      sellerClose: "seller_close",
      refund: "refund",
      reassignReceiver: "reassign_receiver",
      submitDelivery: "submit_delivery",
      reviewDelivery: "review_delivery",
      escalate: "escalate",
      resolve: "resolve",
      raiseAcceptance: "raise_acceptance",
      dropDispute: "drop_dispute",
      proposeArbiter: "propose_arbiter",
      acceptArbiter: "accept_arbiter",
    };
    const covered = new Set<string>();
    for (const [name, method] of Object.entries(methodOf) as [keyof Actions, OrgFunctionName][]) {
      const spec = FUNCTIONS[method];
      const args = spec.inputs.map((i) =>
        name === "setMember" && i.key === "roles" ? ["admin", "finance"] : sampleFor(i.type, i.key),
      );
      const first = args[0];
      current = method;
      seen.length = 0;
      await (actions[name] as (...a: unknown[]) => Promise<unknown>)(...args);
      expect(seen[0]?.method, name).toBe(method);
      expect(seen[0]?.args.length, name).toBe(spec.inputs.length);
      spec.inputs.forEach((i, n) => {
        const expected = i.key === "roles" ? 3 : args[n];
        expect(
          decode(i.type, seen[0]?.args[n] as xdr.ScVal, i.key, i.repr),
          `${name}.${i.key}`,
        ).toEqual(expected);
      });
      if (spec.inputs.length > 0) expect(seen[0]?.source, name).toBe(first);
      covered.add(method);
    }
    const stateChanging = Object.keys(FUNCTIONS).filter(
      (f) =>
        !["budget", "config", "delivery", "member", "po", "treasury", "withdrawal"].includes(f),
    );
    expect([...covered].sort()).toEqual(stateChanging.sort());
  });

  it("buildCall refuses unknown or missing arguments before any network call", async () => {
    const { rpc: r, seen } = fakeRpc({});
    await expect(buildCall(options(r), "approve_po", { caller }, caller)).rejects.toThrow(
      /poId is missing/,
    );
    await expect(
      buildCall(options(r), "approve_po", { caller, poId: 1n, extra: 1 }, caller),
    ).rejects.toThrow(/extra is not an argument/);
    expect(seen).toHaveLength(0);
  });
});
