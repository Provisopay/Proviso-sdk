import { describe, expect, it } from "vitest";
import { ERROR_NAMES } from "../generated/org.ts";
import { ProvisoError } from "./index.ts";
import { ERROR_TEXT, errorFor, isKnownError, KNOWN_ERROR_CODES } from "./messages.ts";

/**
 * Every number in contracts/org/src/errors.rs except the scaffold-only 255.
 * Update this list only when errors.rs gains a number. Numbers are never reused.
 */
const ERRORS_RS: Record<number, string> = {
  1: "NotAuthorized",
  2: "RoleConflict",
  3: "LastAdmin",
  4: "InvalidRoles",
  5: "NotInitialized",
  20: "InvalidAmount",
  21: "InvalidLines",
  22: "InvalidTime",
  23: "InvalidTiers",
  24: "InvalidWindow",
  25: "InvalidAddress",
  26: "Overflow",
  40: "BudgetNotFound",
  41: "BudgetInactive",
  42: "InsufficientBudget",
  43: "InsufficientUnallocated",
  44: "WithdrawalNotFound",
  45: "WithdrawalDone",
  46: "Frozen",
  60: "PoNotFound",
  61: "WrongPoStatus",
  62: "ApprovalExpired",
  63: "AlreadyApproved",
  64: "AboveTopTier",
  65: "DeadlinePassed",
  66: "DeadlineNotPassed",
  67: "RefundTooLarge",
  80: "DeliveryNotFound",
  81: "WrongDeliveryStatus",
  82: "DeliveryUnresolved",
  83: "InvalidQuantities",
  84: "InspectionStillOpen",
  85: "ContestWindowClosed",
  86: "ArbiterMismatch",
};

/** Words a person outside the project would not understand, or that point a finger. */
const BANNED_WORDS = [
  "xdr",
  "ledger",
  "soroban",
  "panic",
  "revert",
  "i128",
  "u64",
  "bytes",
  "hash",
  "tx ",
  "txn",
  "rpc",
  "auth",
  "require_auth",
  "invalid",
  "illegal",
  "wrong input",
  "your fault",
  "you should have",
  "user error",
];

describe("error text table", () => {
  it("covers every number in errors.rs except 255, with the same name", () => {
    for (const [code, name] of Object.entries(ERRORS_RS)) {
      const text = ERROR_TEXT[Number(code)];
      expect(text, `error ${code} (${name}) is missing`).toBeDefined();
      expect(text?.name, `error ${code}`).toBe(name);
    }
  });

  it("matches the generated spec table number for number", () => {
    const fromSpec = Object.fromEntries(
      Object.entries(ERROR_NAMES).map(([code, name]) => [Number(code), name]),
    );
    expect(ERRORS_RS).toEqual(fromSpec);
  });

  it("has no extra numbers that errors.rs does not define", () => {
    for (const code of KNOWN_ERROR_CODES) {
      expect(ERRORS_RS[code], `error ${code} is not in errors.rs`).toBeDefined();
    }
    expect(ERROR_TEXT[255]).toBeUndefined();
  });

  it("keeps every number inside its reserved range", () => {
    const range = (code: number) =>
      code < 20
        ? "roles"
        : code < 40
          ? "input"
          : code < 60
            ? "budget"
            : code < 80
              ? "order"
              : "delivery";
    expect(range(1)).toBe("roles");
    expect(range(26)).toBe("input");
    expect(range(46)).toBe("budget");
    expect(range(67)).toBe("order");
    expect(range(86)).toBe("delivery");
    expect(KNOWN_ERROR_CODES.at(-1)).toBeLessThan(100);
  });

  it("gives every error a message and a next step that are not empty", () => {
    for (const code of KNOWN_ERROR_CODES) {
      const text = ERROR_TEXT[code];
      expect(text?.message.trim().length, `message ${code}`).toBeGreaterThan(20);
      expect(text?.nextStep.trim().length, `next step ${code}`).toBeGreaterThan(10);
      expect(text?.message.endsWith("."), `message ${code} ends with a full stop`).toBe(true);
      expect(text?.nextStep.endsWith("."), `next step ${code} ends with a full stop`).toBe(true);
    }
  });

  it("uses no blockchain jargon and blames nobody", () => {
    for (const code of KNOWN_ERROR_CODES) {
      const text = ERROR_TEXT[code];
      const all = `${text?.message} ${text?.nextStep}`.toLowerCase();
      for (const word of BANNED_WORDS) {
        expect(all, `error ${code} contains "${word}"`).not.toContain(word);
      }
      // A CamelCase name such as WrongPoStatus is a code, not a sentence.
      const raw = `${text?.message} ${text?.nextStep}`;
      expect(raw, `error ${code} shows a raw name`).not.toContain(text?.name ?? "");
    }
  });

  it("says who can help when the person cannot fix it alone", () => {
    expect(ERROR_TEXT[1]?.nextStep).toMatch(/Admin/);
    expect(ERROR_TEXT[41]?.nextStep).toMatch(/Finance/);
    expect(ERROR_TEXT[42]?.nextStep).toMatch(/Finance/);
    expect(ERROR_TEXT[46]?.nextStep).toMatch(/Admin/);
    expect(ERROR_TEXT[65]?.nextStep).toMatch(/Finance/);
    expect(ERROR_TEXT[86]?.nextStep).toMatch(/Admin/);
  });

  it("explains errors that several actions can cause", () => {
    expect(ERROR_TEXT[61]?.message).toMatch(/acknowledge/);
    expect(ERROR_TEXT[61]?.message).toMatch(/delivery/);
    expect(ERROR_TEXT[81]?.message).toMatch(/arbiter/);
  });

  it("uses the product's words", () => {
    const all = Object.values(ERROR_TEXT)
      .map((t) => `${t.message} ${t.nextStep}`)
      .join(" ")
      .toLowerCase();
    for (const word of ["budget", "order", "delivery", "seller", "receiver", "arbiter"]) {
      expect(all).toContain(word);
    }
    for (const word of ["vendor", "supplier", "buyer's agent", "purchase order", "po "]) {
      expect(all).not.toContain(word);
    }
  });
});

describe("errorFor", () => {
  it("returns a ProvisoError with the number, message and next step", () => {
    const error = errorFor(42);
    expect(error).toBeInstanceOf(ProvisoError);
    expect(error.code).toBe(42);
    expect(error.message).toBe(ERROR_TEXT[42]?.message);
    expect(error.nextStep).toBe(ERROR_TEXT[42]?.nextStep);
  });

  it("falls back safely for unknown numbers and keeps the number", () => {
    for (const code of [0, 6, 19, 99, 255, 1000]) {
      const error = errorFor(code);
      expect(error).toBeInstanceOf(ProvisoError);
      expect(error.code).toBe(code);
      expect(error.message).toContain(String(code));
      expect(error.nextStep.length).toBeGreaterThan(10);
      expect(isKnownError(code)).toBe(false);
    }
  });

  it("does not crash on numbers that are not whole", () => {
    expect(errorFor(Number.NaN).message).toContain("unknown");
    expect(errorFor(1.5).message).toContain("unknown");
  });

  it("knows every listed number", () => {
    for (const code of KNOWN_ERROR_CODES) {
      expect(isKnownError(code)).toBe(true);
    }
  });
});
