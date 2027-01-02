import {
  Account,
  Asset,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  rpc,
  type Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import type { Clock } from "../src/tx/track.ts";
import {
  EXPECTED,
  FundingError,
  fullLoop,
  fund,
  mockContext,
  sendAndWait,
  UnknownOutcomeError,
  WrongResultError,
} from "./full-loop.ts";

// Task: S-13. The purchase runs on the mock here; main() runs the same function on testnet.

describe("full loop", () => {
  it("ends at 600 available, 0 reserved, 400 spent and the seller +400", async () => {
    const lines: string[] = [];
    const ctx = mockContext({ log: (l) => lines.push(l) });
    const result = await fullLoop(ctx);
    expect(result).toMatchObject({ available: 600n, reserved: 0n, spent: 400n, seller: 400n });
    expect(lines.some((l) => l.includes("accept 8"))).toBe(true);
    expect(lines.at(-1)).toContain("Correct");
  });

  it("waits for the deadline through the clock, not with a real delay", async () => {
    const sleeps: number[] = [];
    const base = mockContext();
    const clock: Clock = {
      now: base.clock.now,
      sleep: async (ms) => {
        sleeps.push(ms);
        await base.clock.sleep(ms);
      },
    };
    const started = Date.now();
    await fullLoop({ ...base, clock, deadlineSecs: 150, financeClose: true });
    // The contest window is a day, so the wait is about a day of virtual time.
    expect(sleeps.length).toBe(1);
    expect(sleeps[0]).toBeGreaterThan(86_000_000);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("closes as the seller without waiting by default", async () => {
    const sleeps: number[] = [];
    const base = mockContext();
    await fullLoop({
      ...base,
      clock: { now: base.clock.now, sleep: async (ms) => void sleeps.push(ms) },
    });
    expect(sleeps).toEqual([]);
    expect((await base.client.po(1n)).status).toBe("Closed");
  });

  it("fails with the totals it got when the result is wrong", async () => {
    const ctx = mockContext();
    // A balance reader that doubles every reading makes the seller gain 800, not 400.
    const other = {
      ...ctx,
      async sellerBalance() {
        return (await ctx.sellerBalance()) * 2n;
      },
    };
    await expect(fullLoop(other)).rejects.toBeInstanceOf(WrongResultError);
    expect(EXPECTED.sellerGain).toBe(400n);
  });
});

function signedTx(): Transaction {
  const kp = Keypair.random();
  const tx = new TransactionBuilder(new Account(kp.publicKey(), "1"), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({ destination: kp.publicKey(), asset: Asset.native(), amount: "1" }),
    )
    .setTimeout(30)
    .build();
  tx.sign(kp);
  return tx;
}

describe("testnet helpers", () => {
  it("sends once and reports an unknown result instead of resending", async () => {
    let sends = 0;
    let now = 1_000;
    const clock: Clock = {
      now: () => now,
      sleep: async (ms) => {
        now += Math.ceil(ms / 1000);
      },
    };
    const server = {
      sendTransaction: async () => {
        sends++;
        return {
          status: "PENDING",
          hash: "",
          latestLedger: 1,
          latestLedgerCloseTime: 1,
        } as rpc.Api.SendTransactionResponse;
      },
      getTransaction: async () =>
        ({
          status: rpc.Api.GetTransactionStatus.NOT_FOUND,
          latestLedger: 1,
          latestLedgerCloseTime: 1,
          oldestLedger: 1,
          oldestLedgerCloseTime: 1,
          txHash: "",
        }) as rpc.Api.GetTransactionResponse,
    };
    await expect(sendAndWait(server, signedTx(), Networks.TESTNET, clock)).rejects.toBeInstanceOf(
      UnknownOutcomeError,
    );
    expect(sends).toBe(1);
  });

  it("retries Friendbot a few times, then explains the funding problem", async () => {
    let calls = 0;
    const clock: Clock = { now: () => 0, sleep: async () => undefined };
    const server = {
      requestAirdrop: async () => {
        calls++;
        throw new Error("429 Too Many Requests");
      },
    };
    await expect(fund(server, Keypair.random().publicKey(), clock)).rejects.toBeInstanceOf(
      FundingError,
    );
    expect(calls).toBe(3);
    calls = 0;
    const flaky = {
      requestAirdrop: async () => {
        calls++;
        if (calls < 2) throw new Error("503");
        return new Account(Keypair.random().publicKey(), "1");
      },
    };
    await expect(fund(flaky, Keypair.random().publicKey(), clock)).resolves.toBeUndefined();
  });
});
