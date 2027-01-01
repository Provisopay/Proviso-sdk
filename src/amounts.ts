/**
 * Exact conversion between text amounts and `bigint` in the token's smallest unit.
 * Task: S-03. Never uses `number` for the amount, and never rounds.
 *
 * `parseAmount("12.5", 7)` gives `125000000n`. `formatAmount(125000000n, 7)` gives
 * `"12.5000000"`: every one of the token's decimal places is written, so no digit is lost
 * and the text always parses back to the same value.
 *
 * Out of scope: currency symbols, thousands separators and local number formats. The
 * screen removes those before calling `parseAmount`.
 */

/** Largest value a contract `i128` can hold. */
export const I128_MAX = (1n << 127n) - 1n;
/** Smallest value a contract `i128` can hold. */
export const I128_MIN = -(1n << 127n);
/** An `i128` has 39 digits, so more decimal places than this can never fit. */
export const MAX_DECIMALS = 38;
/** Longer text than this cannot be a valid amount and is refused before any work. */
const MAX_TEXT_LENGTH = 64;

export type AmountErrorReason =
  | "not_text"
  | "empty"
  | "too_long"
  | "bad_format"
  | "negative_zero"
  | "too_many_decimals"
  | "out_of_range"
  | "bad_decimals"
  | "not_bigint";

/** Thrown when text is not an exact amount, or an amount cannot be written. */
export class AmountError extends Error {
  readonly reason: AmountErrorReason;

  constructor(reason: AmountErrorReason, message: string) {
    super(message);
    this.name = "AmountError";
    this.reason = reason;
  }
}

/** Only ASCII digits. `[0-9]` never matches digits from other scripts. */
const AMOUNT_PATTERN = /^(-)?([0-9]+)(?:\.([0-9]+))?$/;

function checkDecimals(decimals: number): void {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) {
    throw new AmountError(
      "bad_decimals",
      `Decimal places must be a whole number from 0 to ${MAX_DECIMALS}, not ${String(decimals)}.`,
    );
  }
}

function checkRange(amount: bigint): void {
  if (amount > I128_MAX || amount < I128_MIN) {
    throw new AmountError(
      "out_of_range",
      "This amount is larger than the contract can hold. Use a smaller amount.",
    );
  }
}

/**
 * Turns text such as `"12.5"` into the smallest unit, `125000000n` for 7 decimals.
 *
 * Accepts only plain digits with an optional single `.` and an optional leading `-`.
 * Rejects, rather than guesses: empty text, spaces, `.5`, `5.`, `1e3`, `+1`, `-0`,
 * digits from other scripts, more decimal places than the token has, and values outside
 * the contract's `i128` range.
 */
export function parseAmount(text: string, decimals: number): bigint {
  checkDecimals(decimals);
  if (typeof text !== "string") {
    throw new AmountError("not_text", "Enter the amount as text, such as 12.5.");
  }
  if (text.length === 0) {
    throw new AmountError("empty", "Enter an amount, such as 12.5.");
  }
  if (text.length > MAX_TEXT_LENGTH) {
    throw new AmountError("too_long", "This amount has too many characters to be valid.");
  }
  const match = AMOUNT_PATTERN.exec(text);
  if (match === null) {
    throw new AmountError(
      "bad_format",
      "Use only digits and one decimal point, such as 12.5. " +
        "Do not use spaces, signs, letters or a leading or trailing decimal point.",
    );
  }
  const negative = match[1] === "-";
  const whole = match[2] ?? "";
  const fraction = match[3] ?? "";
  if (fraction.length > decimals) {
    const places = decimals === 1 ? "1 decimal place" : `${decimals} decimal places`;
    throw new AmountError(
      "too_many_decimals",
      `This token allows at most ${places}. ${fraction.length} were given. ` +
        "Remove the extra digits; they are not rounded.",
    );
  }
  const digits = whole + fraction.padEnd(decimals, "0");
  const magnitude = BigInt(digits);
  if (negative && magnitude === 0n) {
    throw new AmountError("negative_zero", "Zero cannot be negative. Enter 0 instead.");
  }
  const amount = negative ? -magnitude : magnitude;
  checkRange(amount);
  return amount;
}

/**
 * Writes an amount in the smallest unit as text with exactly `decimals` decimal places.
 * `125000000n` with 7 decimals gives `"12.5000000"`. Nothing is rounded or dropped.
 */
export function formatAmount(amount: bigint, decimals: number): string {
  checkDecimals(decimals);
  if (typeof amount !== "bigint") {
    throw new AmountError("not_bigint", "Amounts must be bigint values, never number.");
  }
  checkRange(amount);
  const negative = amount < 0n;
  const digits = (negative ? -amount : amount).toString().padStart(decimals + 1, "0");
  const split = digits.length - decimals;
  const whole = digits.slice(0, split);
  const fraction = digits.slice(split);
  const text = decimals === 0 ? whole : `${whole}.${fraction}`;
  return negative ? `-${text}` : text;
}
