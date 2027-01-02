import { rpc, xdr } from "@stellar/stellar-sdk";
import { ProvisoError } from "../errors/index.ts";
import { errorFor } from "../errors/messages.ts";
import { ERROR_CODES, type SpecType } from "../generated/org.ts";
import { RpcError } from "../tx/build.ts";
import type {
  Address,
  Budget,
  Delivery,
  OrgConfig,
  PurchaseOrder,
  Role,
  Treasury,
  Withdrawal,
} from "../types.ts";
import { CodecError, decode, encode } from "./codec.ts";
import { rolesFromBits } from "./convert.ts";

// Task: S-02 (views). Reads the contract's own storage entries from the ledger and
// decodes them with the spec. No simulation, no source account and no fee: a read is a
// read. Missing entries map to the contract's own error numbers, so a screen shows the
// same message whether it read the ledger or simulated a call.
//
// An entry that nobody touched for a long time is archived. The ledger keeps it, but
// the RPC server does not serve it and a transaction cannot use it until it is restored
// (S-10). A view tells the two apart by the contract's counters: an order number below
// the next one exists, so a missing entry for it is archived, not absent.

/** The ledger reads views need. `rpc.Server` from the Stellar SDK satisfies it. */
export interface ViewReader {
  getContractData(
    contract: string,
    key: xdr.ScVal,
    durability?: rpc.Durability,
  ): Promise<rpc.Api.LedgerEntryResult>;
  getLatestLedger(): Promise<rpc.Api.GetLatestLedgerResponse>;
}

/** The entry exists but was archived. Restore it before reading or acting on it. */
export class ArchivedEntryError extends Error {
  readonly key: string;
  constructor(what: string, key: string) {
    super(`${what} has been archived. Restore it before using it. See S-10.`);
    this.name = "ArchivedEntryError";
    this.key = key;
  }
}

const DATA_KEY: SpecType = { udt: "DataKey" };

function dataKey(name: string, values: unknown[] = []): xdr.ScVal {
  return encode(DATA_KEY, { case: name, values }, `DataKey.${name}`);
}

function isNotFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 404;
}

export interface Views {
  config(): Promise<OrgConfig>;
  treasury(): Promise<Treasury>;
  member(member: Address): Promise<Role[]>;
  budget(budgetId: number): Promise<Budget>;
  po(poId: bigint): Promise<PurchaseOrder>;
  delivery(poId: bigint, number: number): Promise<Delivery>;
  withdrawal(withdrawalId: bigint): Promise<Withdrawal>;
}

export function createViews(reader: ViewReader, contract: Address): Views {
  async function latestLedger(): Promise<number> {
    try {
      return (await reader.getLatestLedger()).sequence;
    } catch (error) {
      throw new RpcError("Could not read the latest ledger from the network.", error);
    }
  }

  /** The contract instance's storage entries, where config, treasury and counters live. */
  async function instanceStorage(): Promise<xdr.ScMapEntry[]> {
    let entry: rpc.Api.LedgerEntryResult;
    try {
      entry = await reader.getContractData(
        contract,
        xdr.ScVal.scvLedgerKeyContractInstance(),
        rpc.Durability.Persistent,
      );
    } catch (error) {
      if (isNotFound(error)) {
        throw new RpcError(`No contract instance found at ${contract}.`, error);
      }
      throw new RpcError("Could not read the contract from the network.", error);
    }
    await assertLive(entry, "The contract instance", "instance");
    const data = entry.val;
    if (data.type !== "contractData" || data.contractData.val.type !== "scvContractInstance") {
      throw new RpcError("The contract instance entry had an unknown shape.", entry);
    }
    return data.contractData.val.instance.storage ?? [];
  }

  async function assertLive(
    entry: rpc.Api.LedgerEntryResult,
    what: string,
    key: string,
  ): Promise<void> {
    if (entry.liveUntilLedgerSeq === undefined) return;
    if (entry.liveUntilLedgerSeq < (await latestLedger())) throw new ArchivedEntryError(what, key);
  }

  async function instanceValue(name: string, type: SpecType, repr?: "number"): Promise<unknown> {
    const wanted = dataKey(name).toXdr("base64");
    const storage = await instanceStorage();
    const found = storage.find((e) => e.key.toXdr("base64") === wanted);
    if (found === undefined) {
      // The contract writes a counter only when it hands out the first id (storage.rs
      // next_id_*), so a missing counter on a live org contract means "1".
      if (name.startsWith("Next")) return type === "u64" ? 1n : 1;
      throw new RpcError(
        `The contract at ${contract} has no ${name}. Is it an org contract?`,
        null,
      );
    }
    return decodeValue(type, found.val, name, repr);
  }

  function decodeValue(type: SpecType, value: xdr.ScVal, path: string, repr?: "number"): unknown {
    try {
      return decode(type, value, path, repr);
    } catch (error) {
      if (error instanceof CodecError) {
        throw new RpcError(
          `The contract's ${path} did not match the spec: ${error.message}`,
          error,
        );
      }
      throw error;
    }
  }

  /**
   * Reads one persistent entry. `exists` says whether the entry should exist, given the
   * contract's counters, so a missing one can be reported as archived or as not found.
   */
  async function persistent<T>(
    key: xdr.ScVal,
    type: SpecType,
    what: string,
    notFound: number,
    exists: () => Promise<boolean>,
  ): Promise<T> {
    let entry: rpc.Api.LedgerEntryResult;
    try {
      entry = await reader.getContractData(contract, key, rpc.Durability.Persistent);
    } catch (error) {
      if (!isNotFound(error)) {
        throw new RpcError(`Could not read ${what} from the network.`, error);
      }
      if (await exists()) throw new ArchivedEntryError(what, key.toXdr("base64"));
      throw errorFor(notFound);
    }
    await assertLive(entry, what, key.toXdr("base64"));
    const data = entry.val;
    if (data.type !== "contractData") throw new RpcError(`${what} had an unknown shape.`, entry);
    return decodeValue(type, data.contractData.val, what) as T;
  }

  const nextPoId = () => instanceValue("NextPoId", "u64") as Promise<bigint>;
  const nextBudgetId = () => instanceValue("NextBudgetId", "u32") as Promise<number>;
  const nextWithdrawalId = () => instanceValue("NextWithdrawalId", "u64") as Promise<bigint>;

  const views: Views = {
    config: () => instanceValue("Config", { udt: "Config" }) as Promise<OrgConfig>,
    treasury: () => instanceValue("Treasury", { udt: "Treasury" }) as Promise<Treasury>,
    async member(member) {
      let entry: rpc.Api.LedgerEntryResult;
      const key = dataKey("Member", [member]);
      try {
        entry = await reader.getContractData(contract, key, rpc.Durability.Persistent);
      } catch (error) {
        if (isNotFound(error)) return [];
        throw new RpcError("Could not read the member from the network.", error);
      }
      await assertLive(entry, `Member ${member}`, key.toXdr("base64"));
      const data = entry.val;
      if (data.type !== "contractData")
        throw new RpcError("Member entry had an unknown shape.", entry);
      return rolesFromBits(decodeValue("u32", data.contractData.val, "Member") as number);
    },
    budget: (budgetId) =>
      persistent(
        dataKey("Budget", [budgetId]),
        { udt: "Budget" },
        `Budget ${budgetId}`,
        ERROR_CODES.BudgetNotFound,
        async () => budgetId >= 1 && budgetId < (await nextBudgetId()),
      ),
    po: (poId) =>
      persistent(
        dataKey("Po", [poId]),
        { udt: "PurchaseOrder" },
        `Order ${poId}`,
        ERROR_CODES.PoNotFound,
        async () => poId >= 1n && poId < (await nextPoId()),
      ),
    delivery: (poId, number) =>
      persistent(
        dataKey("Delivery", [poId, number]),
        { udt: "Delivery" },
        `Delivery ${number} of order ${poId}`,
        ERROR_CODES.DeliveryNotFound,
        async () => {
          // A delivery of an order that does not exist is a missing delivery (80), as
          // the contract view says; only an order that exists can hide an archived one.
          try {
            return number >= 1 && number <= (await views.po(poId)).deliveryCount;
          } catch (error) {
            if (error instanceof ProvisoError) return false;
            throw error;
          }
        },
      ),
    withdrawal: (withdrawalId) =>
      persistent(
        dataKey("Withdrawal", [withdrawalId]),
        { udt: "Withdrawal" },
        `Withdrawal ${withdrawalId}`,
        ERROR_CODES.WithdrawalNotFound,
        async () => withdrawalId >= 1n && withdrawalId < (await nextWithdrawalId()),
      ),
  };
  return views;
}
