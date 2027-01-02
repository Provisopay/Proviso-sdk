/**
 * Plain-language text for every contract error number. Task: S-05.
 *
 * Numbers come from `contracts/org/src/errors.rs` in Proviso-contracts and are never
 * reused or renumbered. 1 to 19 are roles, 20 to 39 input, 40 to 59 budgets and
 * treasury, 60 to 79 order state, 80 to 99 delivery and disputes. 255 is the scaffold's
 * NotImplemented and is left out on purpose: it disappears before the interface is frozen.
 *
 * Messages say what happened. Next steps say what the person can do, and who can help
 * when they cannot fix it alone. The text uses the product's words: budget, order,
 * delivery, seller, receiver, arbiter.
 */
import { ProvisoError } from "./index.ts";

export interface ErrorText {
  /** Name in `errors.rs`, for logs and tests. Never shown on its own. */
  name: string;
  /** What happened, in one or two sentences. */
  message: string;
  /** What to do now. Names who can help when the person cannot fix it alone. */
  nextStep: string;
}

const refresh = "Refresh the order to see its current state and the actions open to you.";

export const ERROR_TEXT: Readonly<Record<number, ErrorText>> = Object.freeze({
  // Roles
  1: {
    name: "NotAuthorized",
    message: "This wallet does not hold the role needed for this action.",
    nextStep:
      "Check that you are signed in with the right wallet. If you are, ask an Admin of the organization to give you the role.",
  },
  2: {
    name: "RoleConflict",
    message:
      "The same address cannot play two of these parts on one order. The requester cannot approve, the receiver cannot be the requester or an approver, and the seller cannot be the arbiter.",
    nextStep: "Choose a different person for this part of the order.",
  },
  3: {
    name: "LastAdmin",
    message: "The last Admin cannot be removed, or the organization would have nobody in charge.",
    nextStep: "Add another Admin first, then remove this one.",
  },
  4: {
    name: "InvalidRoles",
    message: "These roles are not a combination the organization allows.",
    nextStep: "Choose from Admin, Finance, Requester, Approver and Receiver, and try again.",
  },
  5: {
    name: "NotInitialized",
    message: "This contract has no organization set up, so nothing can be read or done on it.",
    nextStep:
      "Check the contract address. A Proviso organization contract is set up the moment it is deployed, so this is not one.",
  },

  // Input
  20: {
    name: "InvalidAmount",
    message: "The amount must be above zero.",
    nextStep: "Enter an amount above zero and try again.",
  },
  21: {
    name: "InvalidLines",
    message:
      "An order needs 1 to 10 lines, and every line needs a quantity and a unit price above zero.",
    nextStep: "Fix the lines and submit again.",
  },
  22: {
    name: "InvalidTime",
    message:
      "The dates are not in the right order. The approval deadline must be in the future, the delivery deadline must come after it, and neither can be more than a year away.",
    nextStep: "Choose dates in that order and try again.",
  },
  23: {
    name: "InvalidTiers",
    message:
      "The approval tiers are not usable. Use 1 to 3 tiers, each with a higher limit than the one before and 1 to 5 approvals.",
    nextStep: "Fix the tiers in the organization settings.",
  },
  24: {
    name: "InvalidWindow",
    message: "The inspection window and the contest window must each be between 1 and 30 days.",
    nextStep: "Choose a number of days in that range.",
  },
  25: {
    name: "InvalidAddress",
    message:
      "This address cannot be used here. For example, the organization's own contract can never receive a payment.",
    nextStep: "Choose a different address.",
  },
  26: {
    name: "Overflow",
    message: "These numbers are too large to calculate safely, so nothing was changed.",
    nextStep: "Use smaller amounts or quantities.",
  },

  // Budgets and treasury
  40: {
    name: "BudgetNotFound",
    message: "The organization has no budget with this number.",
    nextStep: "Refresh the budget list and choose an existing budget.",
  },
  41: {
    name: "BudgetInactive",
    message: "This budget is closed to new orders.",
    nextStep: "Choose another budget, or ask Finance to reopen this one.",
  },
  42: {
    name: "InsufficientBudget",
    message:
      "The budget does not have enough available money for this order, so nothing was reserved.",
    nextStep: "Ask Finance to add money to the budget, or reduce the order and submit it again.",
  },
  43: {
    name: "InsufficientUnallocated",
    message: "The organization does not have enough unallocated money for this.",
    nextStep: "Deposit more, or move money out of a budget first.",
  },
  44: {
    name: "WithdrawalNotFound",
    message: "There is no withdrawal request with this number.",
    nextStep: "Refresh the list of withdrawal requests and try again.",
  },
  45: {
    name: "WithdrawalDone",
    message: "This withdrawal was already paid out.",
    nextStep: "Nothing more is needed. Check the transaction history to see the payment.",
  },
  46: {
    name: "Frozen",
    message:
      "The organization is frozen. New deposits, budget changes, orders and approvals are paused. Deliveries, payments, refunds and closing still work.",
    nextStep: "Ask an Admin why the organization is frozen and when it will be unfrozen.",
  },

  // Orders
  60: {
    name: "PoNotFound",
    message: "There is no order with this number in the organization.",
    nextStep: "Check the order number and try again.",
  },
  61: {
    name: "WrongPoStatus",
    message:
      "The order is not in the right state for this action. For example, a seller can only acknowledge an approved order, and only an active order can take a delivery.",
    nextStep: refresh,
  },
  62: {
    name: "ApprovalExpired",
    message: "The time for approving this order has passed, so it can no longer be approved.",
    nextStep: "Ask the requester to cancel it and submit a new order.",
  },
  63: {
    name: "AlreadyApproved",
    message: "This wallet has already approved the order. Each approver counts once.",
    nextStep: "Wait for another approver. You can see who has approved on the order page.",
  },
  64: {
    name: "AboveTopTier",
    message:
      "This order is above the highest approval tier, so no number of approvals can cover it.",
    nextStep: "Reduce the order, or ask an Admin whether the tiers should change.",
  },
  65: {
    name: "DeadlinePassed",
    message: "The delivery deadline for this order has passed.",
    nextStep:
      "For a late delivery, ask Finance to extend the deadline first. If the seller never acknowledged the order, cancel it and submit a new one.",
  },
  66: {
    name: "DeadlineNotPassed",
    message: "The delivery deadline has not passed yet, so the buyer cannot close this order.",
    nextStep: "Wait for the deadline. The seller can close the order at any time.",
  },
  67: {
    name: "RefundTooLarge",
    message: "A refund cannot be more than what was paid on this order, minus earlier refunds.",
    nextStep: "Enter a smaller amount.",
  },

  // Delivery and disputes
  80: {
    name: "DeliveryNotFound",
    message: "There is no delivery with this number on this order.",
    nextStep: "Refresh the order and try again.",
  },
  81: {
    name: "WrongDeliveryStatus",
    message:
      "The delivery is not in the right state for this action. For example, only a contested delivery can go to the arbiter, and a final delivery cannot change.",
    nextStep: refresh,
  },
  82: {
    name: "DeliveryUnresolved",
    message:
      "A delivery on this order is still waiting for a review, a contest window or the arbiter, so the buyer cannot close the order yet.",
    nextStep:
      "Wait for the receiver to review, the contest window to end, or the arbiter to decide. The seller can still close the order at any time.",
  },
  83: {
    name: "InvalidQuantities",
    message:
      "The quantities do not fit the order. A claim cannot be more than what is still undelivered, an accepted amount cannot be more than what was claimed, and at least one line must be above zero.",
    nextStep: "Check each line against the order and try again.",
  },
  84: {
    name: "InspectionStillOpen",
    message:
      "The receiver's inspection window is still open, so this delivery cannot go to the arbiter yet.",
    nextStep:
      "Wait until the inspection window ends. If the receiver has still not reviewed by then, you can escalate.",
  },
  85: {
    name: "ContestWindowClosed",
    message: "The time to contest this review has passed, so the accepted amounts are final.",
    nextStep:
      "If items are still undelivered and the deadline allows, submit a new delivery for them.",
  },
  86: {
    name: "ArbiterMismatch",
    message: "The arbiter named here is not the one the Admin proposed.",
    nextStep: "Check the proposed arbiter with the Admin and accept exactly that address.",
  },
});

/** Every error number that has text. Sorted, for tests and documentation. */
export const KNOWN_ERROR_CODES: readonly number[] = Object.freeze(
  Object.keys(ERROR_TEXT)
    .map(Number)
    .sort((a, b) => a - b),
);

export function isKnownError(code: number): boolean {
  return Object.hasOwn(ERROR_TEXT, code);
}

/**
 * Builds a `ProvisoError` for a contract error number.
 * Unknown numbers get a safe fallback that still includes the number, so it can be reported.
 */
export function errorFor(code: number): ProvisoError {
  const text = ERROR_TEXT[code];
  if (text !== undefined) {
    return new ProvisoError(code, text.message, text.nextStep);
  }
  const shown = Number.isInteger(code) ? String(code) : "unknown";
  return new ProvisoError(
    code,
    `The contract refused this action with error number ${shown}, which this app does not recognize. Nothing was changed.`,
    "Refresh and try again. If it happens again, tell your organization's Admin the error number so it can be reported.",
  );
}
