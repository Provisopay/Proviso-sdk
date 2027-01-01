import {
  Account,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  rpc,
  type Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import type { TxState } from "./index.ts";
import { type Clock, lookup, submitOnce, track } from "./track.ts";

const keys = Keypair.random();
const EXPIRES = 1_700_000_300;

function signedTx(maxTime = EXPIRES): { xdr: string; hash: string } {
  const tx = new TransactionBuilder(new Account(keys.publicKey(), "1"), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
    timebounds: { minTime: 0, maxTime },
  })
    .addOperation(Operation.bumpSequence({ bumpTo: "2" }))
    .build();
  tx.sign(keys);
  return { xdr: tx.toXDR(), hash: Buffer.from(tx.hash()).toString("hex") };
}

/** A clock whose sleeps resolve in order, so tests never wait. */
function fakeClock(start = EXPIRES - 200): Clock & { time: number; sleeps: number[] } {
  const clock = {
    time: start,
    sleeps: [] as number[],
    now: () => clock.time,
    sleep: (ms: number) => {
      clock.sleeps.push(ms);
      clock.time += Math.ceil(ms / 1000);
      return Promise.resolve();
    },
  };
  return clock;
}

const sendAnswer = (
  status: rpc.Api.SendTransactionStatus,
  hash: string,
): rpc.Api.SendTransactionResponse => ({
  status,
  hash,
  latestLedger: 10,
  latestLedgerCloseTime: EXPIRES - 200,
});

type Get = rpc.Api.GetTransactionResponse;
const base = {
  latestLedger: 100,
  latestLedgerCloseTime: EXPIRES - 100,
  oldestLedger: 1,
  oldestLedgerCloseTime: EXPIRES - 100_000,
};
const notFound = (hash: string, extra: Partial<typeof base> = {}): Get => ({
  ...base,
  ...extra,
  status: rpc.Api.GetTransactionStatus.NOT_FOUND,
  txHash: hash,
});
const found = (hash: string, status: "SUCCESS" | "FAILED"): Get =>
  ({
    ...base,
    status:
      status === "SUCCESS"
        ? rpc.Api.GetTransactionStatus.SUCCESS
        : rpc.Api.GetTransactionStatus.FAILED,
    txHash: hash,
    ledger: 99,
  }) as unknown as Get;

describe("submitOnce", () => {
  it("sends exactly once and returns the hash and Submitted on PENDING", async () => {
    const { xdr, hash } = signedTx();
    let sends = 0;
    const r = {
      sendTransaction: (tx: Transaction) => {
        sends++;
        return Promise.resolve(sendAnswer("PENDING", Buffer.from(tx.hash()).toString("hex")));
      },
    };
    const result = await submitOnce({
      rpc: r,
      signedXdr: xdr,
      networkPassphrase: Networks.TESTNET,
    });
    expect(sends).toBe(1);
    expect(result).toEqual({
      hash,
      state: "Submitted",
      sendStatus: "PENDING",
      expiresAt: EXPIRES,
      firstSentAt: EXPIRES - 200,
    });
  });

  it("sends exactly once even when the server never answers", async () => {
    const { xdr, hash } = signedTx();
    let sends = 0;
    const clock = fakeClock();
    const r = {
      sendTransaction: () => {
        sends++;
        return new Promise<rpc.Api.SendTransactionResponse>(() => {});
      },
    };
    const result = await submitOnce({
      rpc: r,
      clock,
      signedXdr: xdr,
      networkPassphrase: Networks.TESTNET,
      sendTimeoutMs: 5_000,
    });
    expect(sends).toBe(1);
    expect(result.state).toBe("Unknown");
    expect(result.hash).toBe(hash);
    expect(result.sendStatus).toBe("no-answer");
    expect(clock.sleeps).toEqual([5_000]);
  });

  it("returns Unknown with the hash when the connection drops after sending", async () => {
    const { xdr, hash } = signedTx();
    const r = { sendTransaction: () => Promise.reject(new Error("socket hang up")) };
    const result = await submitOnce({
      rpc: r,
      signedXdr: xdr,
      networkPassphrase: Networks.TESTNET,
    });
    expect(result).toMatchObject({
      hash,
      state: "Unknown",
      sendStatus: "no-answer",
      detail: "socket hang up",
    });
  });

  it("treats a DUPLICATE answer as already submitted, not as an error", async () => {
    const { xdr, hash } = signedTx();
    const r = { sendTransaction: () => Promise.resolve(sendAnswer("DUPLICATE", hash)) };
    const result = await submitOnce({
      rpc: r,
      signedXdr: xdr,
      networkPassphrase: Networks.TESTNET,
    });
    expect(result.state).toBe("Submitted");
    expect(result.sendStatus).toBe("DUPLICATE");
  });

  it("returns Failed on ERROR and Unknown on TRY_AGAIN_LATER without resending", async () => {
    const { xdr, hash } = signedTx();
    let sends = 0;
    const error = {
      sendTransaction: () => {
        sends++;
        return Promise.resolve(sendAnswer("ERROR", hash));
      },
    };
    expect(
      (await submitOnce({ rpc: error, signedXdr: xdr, networkPassphrase: Networks.TESTNET })).state,
    ).toBe("Failed");
    const later = {
      sendTransaction: () => {
        sends++;
        return Promise.resolve(sendAnswer("TRY_AGAIN_LATER", hash));
      },
    };
    const result = await submitOnce({
      rpc: later,
      signedXdr: xdr,
      networkPassphrase: Networks.TESTNET,
    });
    expect(result.state).toBe("Unknown");
    expect(result.sendStatus).toBe("TRY_AGAIN_LATER");
    expect(sends).toBe(2);
  });

  it("refuses an unsigned transaction without sending", async () => {
    const tx = new TransactionBuilder(new Account(keys.publicKey(), "1"), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(Operation.bumpSequence({ bumpTo: "2" }))
      .setTimeout(30)
      .build();
    let sends = 0;
    const r = {
      sendTransaction: () => {
        sends++;
        return Promise.resolve(sendAnswer("PENDING", "x"));
      },
    };
    await expect(
      submitOnce({ rpc: r, signedXdr: tx.toXDR(), networkPassphrase: Networks.TESTNET }),
    ).rejects.toThrow(/not signed/);
    expect(sends).toBe(0);
  });
});

/** An ERROR answer carrying one transaction result code. */
const errorAnswer = (type: string, hash: string): rpc.Api.SendTransactionResponse =>
  ({ ...sendAnswer("ERROR", hash), errorResult: { result: { type } } }) as never;

describe("submitOnce, when the transaction may already have been included", () => {
  const { xdr, hash } = signedTx();
  const submit = (answer: rpc.Api.SendTransactionResponse, extra: { firstSentAt?: number } = {}) =>
    submitOnce({
      rpc: { sendTransaction: () => Promise.resolve(answer) },
      clock: fakeClock(),
      signedXdr: xdr,
      networkPassphrase: Networks.TESTNET,
      ...extra,
    });

  it.each(["txBadSeq", "txTooLate"])("reports %s as Unknown, not Failed", async (code) => {
    const result = await submit(errorAnswer(code, hash));
    expect(result).toMatchObject({ state: "Unknown", sendStatus: "ERROR", detail: code });
  });

  it("still reports other rejections of a first send as Failed", async () => {
    const result = await submit(errorAnswer("txInsufficientBalance", hash));
    expect(result).toMatchObject({ state: "Failed", detail: "txInsufficientBalance" });
  });

  it("reports any rejection of a repeat send as Unknown", async () => {
    const result = await submit(errorAnswer("txInsufficientFee", hash), {
      firstSentAt: EXPIRES - 280,
    });
    expect(result).toMatchObject({ state: "Unknown", detail: "txInsufficientFee" });
  });

  it("keeps the first send time when the same transaction is sent again", async () => {
    const result = await submit(sendAnswer("PENDING", hash), { firstSentAt: EXPIRES - 280 });
    expect(result.firstSentAt).toBe(EXPIRES - 280);
  });

  it.each([0, Number.NaN])("keeps an unknown first send time unknown (%s)", async (sent) => {
    const result = await submit(sendAnswer("PENDING", hash), { firstSentAt: sent });
    expect(result.firstSentAt).toBe(0);
  });

  it("uses the network's time when the local clock runs ahead", async () => {
    const result = await submitOnce({
      rpc: { sendTransaction: () => Promise.resolve(sendAnswer("PENDING", hash)) },
      clock: fakeClock(EXPIRES + 9_999),
      signedXdr: xdr,
      networkPassphrase: Networks.TESTNET,
    });
    expect(result.firstSentAt).toBe(EXPIRES - 200);
  });

  it("records the send time even when the server never answers", async () => {
    const result = await submitOnce({
      rpc: { sendTransaction: () => Promise.reject(new Error("socket hang up")) },
      clock: fakeClock(EXPIRES - 150),
      signedXdr: xdr,
      networkPassphrase: Networks.TESTNET,
    });
    expect(result.firstSentAt).toBe(EXPIRES - 150);
  });
});

describe("lookup", () => {
  const { hash } = signedTx();
  const firstSentAt = EXPIRES - 200;

  it("returns Confirmed only when the network reports success", async () => {
    const r = { getTransaction: () => Promise.resolve(found(hash, "SUCCESS")) };
    const result = await lookup({
      rpc: r,
      hash,
      expiresAt: EXPIRES,
      firstSentAt,
      clock: fakeClock(),
    });
    expect(result.state).toBe("Confirmed");
    expect(result.result?.status).toBe("SUCCESS");
  });

  it("returns Failed when the network reports failure", async () => {
    const r = { getTransaction: () => Promise.resolve(found(hash, "FAILED")) };
    expect(
      (await lookup({ rpc: r, hash, expiresAt: EXPIRES, firstSentAt, clock: fakeClock() })).state,
    ).toBe("Failed");
  });

  it("stays Unknown while not found and not yet expired", async () => {
    const r = { getTransaction: () => Promise.resolve(notFound(hash)) };
    const result = await lookup({
      rpc: r,
      hash,
      expiresAt: EXPIRES,
      firstSentAt,
      clock: fakeClock(EXPIRES - 10),
    });
    expect(result.state).toBe("Unknown");
  });

  it("stays Unknown when the RPC server fails", async () => {
    const r = { getTransaction: () => Promise.reject(new Error("fetch failed")) };
    const result = await lookup({
      rpc: r,
      hash,
      expiresAt: EXPIRES,
      firstSentAt,
      clock: fakeClock(EXPIRES + 9999),
    });
    expect(result).toEqual({ state: "Unknown", detail: "fetch failed" });
  });

  it("stays Unknown when expired but the server history is too short", async () => {
    const late = { latestLedgerCloseTime: EXPIRES + 500, oldestLedgerCloseTime: EXPIRES + 100 };
    const r = { getTransaction: () => Promise.resolve(notFound(hash, late)) };
    const result = await lookup({
      rpc: r,
      hash,
      expiresAt: EXPIRES,
      firstSentAt,
      clock: fakeClock(EXPIRES + 500),
    });
    expect(result.state).toBe("Unknown");
    expect(result.detail).toMatch(/history/);
  });

  it("becomes Failed only when expired, absent, and the history covers the window", async () => {
    const late = { latestLedgerCloseTime: EXPIRES + 500, oldestLedgerCloseTime: EXPIRES - 5_000 };
    const r = { getTransaction: () => Promise.resolve(notFound(hash, late)) };
    const result = await lookup({
      rpc: r,
      hash,
      expiresAt: EXPIRES,
      firstSentAt,
      clock: fakeClock(EXPIRES + 500),
    });
    expect(result.state).toBe("Failed");
    // The local clock alone is not enough: the network must also be past the expiry.
    const early = { latestLedgerCloseTime: EXPIRES - 5, oldestLedgerCloseTime: EXPIRES - 5_000 };
    const r2 = { getTransaction: () => Promise.resolve(notFound(hash, early)) };
    expect(
      (
        await lookup({
          rpc: r2,
          hash,
          expiresAt: EXPIRES,
          firstSentAt,
          clock: fakeClock(EXPIRES + 500),
        })
      ).state,
    ).toBe("Unknown");
  });

  // Regression: history was compared with the expiry, not with the send. A payment included
  // early in its window and then aged out of history was reported as never included.
  it.each([
    ["starts after the send", EXPIRES - 100],
    ["starts at the send, inside the margin", EXPIRES - 200],
    ["is missing from the answer", undefined as unknown as number],
  ])("stays Unknown when the server history %s", async (_name, oldestLedgerCloseTime) => {
    const late = { latestLedgerCloseTime: EXPIRES + 90_000, oldestLedgerCloseTime };
    const r = { getTransaction: () => Promise.resolve(notFound(hash, late)) };
    const clock = fakeClock(EXPIRES + 90_000);
    const result = await lookup({ rpc: r, hash, expiresAt: EXPIRES, firstSentAt, clock });
    expect(result.state).toBe("Unknown");
    expect(result.detail).toMatch(/history/);
  });

  it.each([0, Number.NaN])("stays Unknown when the send time is %s", async (sent) => {
    const late = { latestLedgerCloseTime: EXPIRES + 500, oldestLedgerCloseTime: 1 };
    const r = { getTransaction: () => Promise.resolve(notFound(hash, late)) };
    const clock = fakeClock(EXPIRES + 500);
    const result = await lookup({ rpc: r, hash, expiresAt: EXPIRES, firstSentAt: sent, clock });
    expect(result.state).toBe("Unknown");
  });

  it("never fails a transaction without an expiry by absence", async () => {
    const r = {
      getTransaction: () =>
        Promise.resolve(notFound(hash, { latestLedgerCloseTime: EXPIRES + 99_999 })),
    };
    expect(
      (
        await lookup({
          rpc: r,
          hash,
          expiresAt: 0,
          firstSentAt,
          clock: fakeClock(EXPIRES + 99_999),
        })
      ).state,
    ).toBe("Unknown");
  });
});

describe("track", () => {
  const { hash } = signedTx();
  const firstSentAt = EXPIRES - 200;

  it("measures its time limit with the supplied clock", async () => {
    let calls = 0;
    const r = {
      getTransaction: () => {
        calls++;
        if (calls > 50) return Promise.resolve(found(hash, "SUCCESS"));
        return Promise.resolve(notFound(hash));
      },
    };
    const clock = fakeClock();
    const input = { rpc: r, hash, expiresAt: EXPIRES, firstSentAt, clock };
    const result = await track({ ...input, timeoutMs: 10_000, intervalMs: 2_000 });
    expect(result.state).toBe("Unknown");
    expect(calls).toBe(6);
  });

  it("moves from Unknown to Confirmed through repeated lookups and reports each change", async () => {
    const answers = [notFound(hash), notFound(hash), found(hash, "SUCCESS")];
    let calls = 0;
    const r = {
      getTransaction: () => Promise.resolve(answers[Math.min(calls++, answers.length - 1)] as Get),
    };
    const clock = fakeClock();
    const seen: TxState[] = [];
    const result = await track({
      rpc: r,
      hash,
      expiresAt: EXPIRES,
      firstSentAt,
      clock,
      intervalMs: 1000,
      onChange: (s) => seen.push(s),
    });
    expect(result.state).toBe("Confirmed");
    expect(calls).toBe(3);
    expect(clock.sleeps).toEqual([1000, 1000]);
    expect(seen).toEqual(["Unknown", "Confirmed"]);
  });

  it("moves from Unknown to Failed through lookup", async () => {
    const r = { getTransaction: () => Promise.resolve(found(hash, "FAILED")) };
    expect(
      (await track({ rpc: r, hash, expiresAt: EXPIRES, firstSentAt, clock: fakeClock() })).state,
    ).toBe("Failed");
  });

  it("gives up with Unknown after the time limit, never with Failed", async () => {
    let calls = 0;
    const r = {
      getTransaction: () => {
        calls++;
        return Promise.resolve(notFound(hash));
      },
    };
    const result = await track({
      rpc: r,
      hash,
      expiresAt: EXPIRES,
      firstSentAt,
      clock: fakeClock(),
      timeoutMs: 0,
      intervalMs: 1,
    });
    expect(result.state).toBe("Unknown");
    expect(calls).toBe(1);
  });
});
