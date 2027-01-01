import { describe, expect, it } from "vitest";
import { AmountError, formatAmount, I128_MAX, I128_MIN, parseAmount } from "./amounts.ts";

const USDC = 7;

function reasonOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof AmountError) return error.reason;
    throw error;
  }
  throw new Error("expected an AmountError");
}

describe("parseAmount", () => {
  it("turns 12.5 with 7 decimals into 125000000n", () => {
    expect(parseAmount("12.5", USDC)).toBe(125000000n);
  });

  it("pads missing decimal places and accepts whole numbers", () => {
    expect(parseAmount("50", USDC)).toBe(500000000n);
    expect(parseAmount("0", USDC)).toBe(0n);
    expect(parseAmount("0.0000001", USDC)).toBe(1n);
    expect(parseAmount("1000.00", 2)).toBe(100000n);
  });

  it("works with zero decimals", () => {
    expect(parseAmount("42", 0)).toBe(42n);
    expect(reasonOf(() => parseAmount("42.0", 0))).toBe("too_many_decimals");
  });

  it("rejects an eighth decimal instead of rounding", () => {
    expect(reasonOf(() => parseAmount("12.50000001", USDC))).toBe("too_many_decimals");
    expect(reasonOf(() => parseAmount("0.00000000", USDC))).toBe("too_many_decimals");
  });

  it("rejects unclear text", () => {
    const cases: Record<string, string> = {
      "": "empty",
      " ": "bad_format",
      " 1": "bad_format",
      "1 ": "bad_format",
      "1 000": "bad_format",
      ".5": "bad_format",
      "5.": "bad_format",
      "1e3": "bad_format",
      "+1": "bad_format",
      "1,5": "bad_format",
      "1.2.3": "bad_format",
      "--1": "bad_format",
      "0x10": "bad_format",
      NaN: "bad_format",
      Infinity: "bad_format",
      "１２": "bad_format",
      "١٢": "bad_format",
      "१२": "bad_format",
    };
    for (const [text, reason] of Object.entries(cases)) {
      expect(
        reasonOf(() => parseAmount(text, USDC)),
        JSON.stringify(text),
      ).toBe(reason);
    }
  });

  it("rejects negative zero but accepts other negatives", () => {
    expect(reasonOf(() => parseAmount("-0", USDC))).toBe("negative_zero");
    expect(reasonOf(() => parseAmount("-0.000", USDC))).toBe("negative_zero");
    expect(parseAmount("-1.5", USDC)).toBe(-15000000n);
  });

  it("accepts the largest i128 value and rejects one more", () => {
    const max = I128_MAX.toString();
    expect(parseAmount(max, 0)).toBe(I128_MAX);
    expect(reasonOf(() => parseAmount((I128_MAX + 1n).toString(), 0))).toBe("out_of_range");
    expect(parseAmount(I128_MIN.toString(), 0)).toBe(I128_MIN);
    expect(reasonOf(() => parseAmount((I128_MIN - 1n).toString(), 0))).toBe("out_of_range");
    // The range check applies after scaling by the decimals.
    expect(reasonOf(() => parseAmount(max, USDC))).toBe("out_of_range");
  });

  it("refuses text that is too long before doing any work", () => {
    expect(reasonOf(() => parseAmount("1".repeat(65), 0))).toBe("too_long");
  });

  it("rejects bad decimal settings", () => {
    expect(reasonOf(() => parseAmount("1", -1))).toBe("bad_decimals");
    expect(reasonOf(() => parseAmount("1", 1.5))).toBe("bad_decimals");
    expect(reasonOf(() => parseAmount("1", 39))).toBe("bad_decimals");
    expect(reasonOf(() => parseAmount("1", Number.NaN))).toBe("bad_decimals");
  });

  it("rejects values that are not text", () => {
    expect(reasonOf(() => parseAmount(12.5 as unknown as string, USDC))).toBe("not_text");
    expect(reasonOf(() => parseAmount(12n as unknown as string, USDC))).toBe("not_text");
  });

  it("explains the problem in plain words", () => {
    expect(() => parseAmount("12.50000001", USDC)).toThrow(/at most 7 decimal places/);
    expect(() => parseAmount("1.5", 1)).not.toThrow();
    expect(() => parseAmount("1.55", 1)).toThrow(/at most 1 decimal place\./);
  });
});

describe("formatAmount", () => {
  it("writes every decimal place", () => {
    expect(formatAmount(125000000n, USDC)).toBe("12.5000000");
    expect(formatAmount(0n, USDC)).toBe("0.0000000");
    expect(formatAmount(1n, USDC)).toBe("0.0000001");
    expect(formatAmount(-15000000n, USDC)).toBe("-1.5000000");
  });

  it("writes whole numbers when the token has no decimals", () => {
    expect(formatAmount(42n, 0)).toBe("42");
    expect(formatAmount(-42n, 0)).toBe("-42");
  });

  it("keeps the largest values intact", () => {
    expect(formatAmount(I128_MAX, 0)).toBe("170141183460469231731687303715884105727");
    expect(formatAmount(I128_MAX, USDC)).toBe("17014118346046923173168730371588.4105727");
    expect(reasonOf(() => formatAmount(I128_MAX + 1n, 0))).toBe("out_of_range");
    expect(reasonOf(() => formatAmount(I128_MIN - 1n, 0))).toBe("out_of_range");
  });

  it("rejects number and other non-bigint values", () => {
    expect(reasonOf(() => formatAmount(12.5 as unknown as bigint, USDC))).toBe("not_bigint");
    expect(reasonOf(() => formatAmount("12" as unknown as bigint, USDC))).toBe("not_bigint");
  });
});

describe("round trips", () => {
  // Small deterministic generator, so a failure can be reproduced from the seed.
  function* randomBigints(seed: number, count: number): Generator<bigint> {
    let state = BigInt(seed);
    for (let i = 0; i < count; i++) {
      state = (state * 6364136223846793005n + 1442695040888963407n) % (1n << 64n);
      const bits = Number(state % 128n);
      const magnitude = (state >> 3n) % (1n << BigInt(bits === 0 ? 1 : bits));
      const value = magnitude > I128_MAX ? I128_MAX : magnitude;
      yield state % 2n === 0n ? value : -value;
    }
  }

  it("survive formatting then parsing for random amounts and decimals", () => {
    let checked = 0;
    for (const amount of randomBigints(2027, 2000)) {
      const decimals = Number(((amount < 0n ? -amount : amount) + BigInt(checked)) % 39n);
      const text = formatAmount(amount, decimals);
      expect(parseAmount(text, decimals), `${amount} with ${decimals} decimals`).toBe(amount);
      checked++;
    }
    expect(checked).toBe(2000);
  });

  it("survive parsing then formatting for random text", () => {
    for (const amount of randomBigints(7, 500)) {
      const text = formatAmount(amount, USDC);
      expect(formatAmount(parseAmount(text, USDC), USDC)).toBe(text);
    }
  });
});
