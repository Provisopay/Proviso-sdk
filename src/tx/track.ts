import { rpc, type Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import type { TxState } from "./index.ts";

// LOCKED. Task: S-09. Design: FLOW.md section 11, "One transaction".
//
// Sending is the one step that cannot be undone. If the network does not answer, the
// payment may still have happened, so an unknown result is looked up by hash and never
// resent. `submitOnce` calls `sendTransaction` exactly once, whatever happens after.

/** The RPC calls this needs. `rpc.Server` from the Stellar SDK satisfies it. */
export interface TrackRpc {
  sendTransaction(tx: Transaction): Promise<rpc.Api.SendTransactionResponse>;
  getTransaction(hash: string): Promise<rpc.Api.GetTransactionResponse>;
}

/** Time, as an input so tests run instantly. */
export interface Clock {
  /** Unix seconds. */
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const systemClock: Clock = {
  now: () => Math.floor(Date.now() / 1000),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export interface Submitted {
  /** Hex transaction hash. Keep it: it is the only way to find the result later. */
  hash: string;
  state: Extract<TxState, "Submitted" | "Failed" | "Unknown">;
  /** What the RPC server answered, for the screen and the log. */
  sendStatus: rpc.Api.SendTransactionStatus | "no-answer";
  /** Unix seconds after which the transaction can no longer be included. 0 if unbounded. */
  expiresAt: number;
  /**
   * Unix seconds of the first send. The transaction cannot have been included before this.
   * Keep it with the hash: `lookup` needs it, and so does any later send of the same XDR.
   */
  firstSentAt: number;
  detail?: string;
}

export interface SubmitInput {
  rpc: Pick<TrackRpc, "sendTransaction">;
  clock?: Clock;
  signedXdr: string;
  networkPassphrase: string;
  /** How long to wait for the send answer before reporting Unknown. Default 10 s. */
  sendTimeoutMs?: number;
  /**
   * Set this when the same signed transaction was sent before: the `firstSentAt` from that
   * send, or 0 if it was lost. Leaving it out says this is the first send.
   */
  firstSentAt?: number;
}

function hexHash(tx: Transaction): string {
  return Array.from(tx.hash(), (b) => b.toString(16).padStart(2, "0")).join("");
}

function expiresAt(tx: Transaction): number {
  const max = tx.timeBounds?.maxTime;
  return max === undefined ? 0 : Number(max);
}

function withTimeout<T>(promise: Promise<T>, ms: number, clock: Clock): Promise<T | "timeout"> {
  return Promise.race([promise, clock.sleep(ms).then(() => "timeout" as const)]);
}

/**
 * Rejections that an already included transaction also produces when it is sent again: its
 * sequence number is used up, or its time has passed. They do not prove it never ran.
 */
const MAY_HAVE_RUN: ReadonlySet<string> = new Set(["txBadSeq", "txTooLate"]);

/** The time as a number, or 0 when it is missing or not positive. */
function knownTime(time: unknown): number {
  const value = Number(time);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Sends a signed transaction exactly once and returns its hash as soon as the server
 * answers. A timeout or lost connection gives `Unknown` with the hash: call `lookup`.
 */
export async function submitOnce(input: SubmitInput): Promise<Submitted> {
  const clock = input.clock ?? systemClock;
  const parsed = TransactionBuilder.fromXDR(input.signedXdr, input.networkPassphrase);
  if ("innerTransaction" in parsed) throw new Error("Fee-bump transactions are not used here.");
  const tx: Transaction = parsed;
  if (tx.signatures.length === 0) throw new Error("The transaction is not signed.");
  const hash = hexHash(tx);
  const expiry = expiresAt(tx);
  const isRepeat = input.firstSentAt !== undefined;
  const now = knownTime(clock.now());
  // A repeat send whose first time is not known stays 0, so absence never counts as Failed.
  const sentAt = isRepeat ? Math.min(knownTime(input.firstSentAt), now) : now;
  const sending = input.rpc.sendTransaction(tx);
  // Never let a rejected promise go unobserved if the timeout wins the race.
  sending.catch(() => undefined);
  let answer: rpc.Api.SendTransactionResponse | "timeout";
  try {
    answer = await withTimeout(sending, input.sendTimeoutMs ?? 10_000, clock);
  } catch (error) {
    return {
      hash,
      state: "Unknown",
      sendStatus: "no-answer",
      expiresAt: expiry,
      firstSentAt: sentAt,
      detail: error instanceof Error ? error.message : "Connection lost while sending.",
    };
  }
  if (answer === "timeout") {
    return {
      hash,
      state: "Unknown",
      sendStatus: "no-answer",
      expiresAt: expiry,
      firstSentAt: sentAt,
    };
  }
  // The local clock may run ahead. The network's own time is a second upper limit.
  const networkTime = knownTime(answer.latestLedgerCloseTime);
  const firstSentAt = networkTime === 0 ? sentAt : Math.min(sentAt, networkTime);
  const common = { hash, sendStatus: answer.status, expiresAt: expiry, firstSentAt };
  switch (answer.status) {
    case "PENDING":
      return { ...common, state: "Submitted" };
    case "DUPLICATE":
      // Already in the queue from an earlier send: the same transaction cannot run twice.
      return { ...common, state: "Submitted" };
    case "ERROR": {
      // This send was rejected, but an earlier send of the same transaction may have run.
      const detail = answer.errorResult?.result.type ?? "rejected";
      const mayHaveRun = isRepeat || MAY_HAVE_RUN.has(detail);
      return { ...common, state: mayHaveRun ? "Unknown" : "Failed", detail };
    }
    case "TRY_AGAIN_LATER":
      // Not accepted now. It is not resent here; the person decides after a lookup.
      return { ...common, state: "Unknown" };
    default:
      return { ...common, state: "Unknown" };
  }
}

export interface Lookup {
  state: Extract<TxState, "Confirmed" | "Failed" | "Unknown">;
  /** Present when the network has the result. */
  result?: rpc.Api.GetSuccessfulTransactionResponse | rpc.Api.GetFailedTransactionResponse;
  detail: string;
}

export interface LookupInput {
  rpc: Pick<TrackRpc, "getTransaction">;
  clock?: Clock;
  hash: string;
  /** From `submitOnce`. 0 means the transaction never expires, so it can never be Failed by absence. */
  expiresAt: number;
  /** From `submitOnce`. 0 means not known, so it can never be Failed by absence. */
  firstSentAt: number;
  /**
   * Seconds after expiry before an absent transaction is called Failed, and before the
   * first send that the server's history must reach. Default 60.
   */
  expiryMarginSecs?: number;
}

/**
 * One look at the network. `Unknown` stays `Unknown` until the transaction is found, or
 * until it has expired and the server's history reaches back far enough to be sure it
 * was never included.
 */
export async function lookup(input: LookupInput): Promise<Lookup> {
  const clock = input.clock ?? systemClock;
  let response: rpc.Api.GetTransactionResponse;
  try {
    response = await input.rpc.getTransaction(input.hash);
  } catch (error) {
    return {
      state: "Unknown",
      detail: error instanceof Error ? error.message : "The network did not answer.",
    };
  }
  switch (response.status) {
    case rpc.Api.GetTransactionStatus.SUCCESS:
      return {
        state: "Confirmed",
        result: response,
        detail: `Included in ledger ${response.ledger}.`,
      };
    case rpc.Api.GetTransactionStatus.FAILED:
      return {
        state: "Failed",
        result: response,
        detail: `Rejected in ledger ${response.ledger}.`,
      };
    case rpc.Api.GetTransactionStatus.NOT_FOUND: {
      if (input.expiresAt === 0) {
        return {
          state: "Unknown",
          detail: "Not found yet. The transaction has no expiry, so keep looking.",
        };
      }
      const margin = input.expiryMarginSecs ?? 60;
      const expired =
        clock.now() >= input.expiresAt + margin &&
        response.latestLedgerCloseTime >= input.expiresAt + margin;
      if (!expired) {
        return { state: "Unknown", detail: "Not found yet. It may still be included." };
      }
      // The server only knows transactions back to oldestLedger. The transaction could have
      // been included at any time from the first send, so history must reach back to then.
      // Otherwise absence proves nothing. A missing or invalid time also fails this test.
      const coversSend =
        input.firstSentAt > 0 && response.oldestLedgerCloseTime <= input.firstSentAt - margin;
      if (!coversSend) {
        return {
          state: "Unknown",
          detail:
            "Expired, but this server's history does not reach back far enough to be sure it was not included.",
        };
      }
      return { state: "Failed", detail: "Expired and never included." };
    }
    default:
      return { state: "Unknown", detail: "Unexpected answer from the network." };
  }
}

export interface TrackInput extends LookupInput {
  /** Stop waiting after this long and report Unknown. Default 60 s. */
  timeoutMs?: number;
  /** Delay between looks. Default 2 s. */
  intervalMs?: number;
  /** Called on every state change, for the screen. */
  onChange?: (state: TxState) => void;
}

/**
 * Looks repeatedly until Confirmed or Failed, or until the time limit passes, in which
 * case it returns Unknown. It never sends anything.
 */
export async function track(input: TrackInput): Promise<Lookup> {
  const clock = input.clock ?? systemClock;
  const deadline = clock.now() * 1000 + (input.timeoutMs ?? 60_000);
  const interval = input.intervalMs ?? 2_000;
  let last: Lookup = { state: "Unknown", detail: "Not looked up yet." };
  let lastState: TxState = "Submitted";
  for (;;) {
    last = await lookup({ ...input, clock });
    if (last.state !== lastState) {
      lastState = last.state;
      input.onChange?.(last.state);
    }
    if (last.state !== "Unknown") return last;
    if (clock.now() * 1000 >= deadline) return last;
    await clock.sleep(interval);
  }
}
