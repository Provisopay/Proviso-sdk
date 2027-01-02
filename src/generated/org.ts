// Generated from spec/org.v1.json by scripts/generate.mjs. Do not edit.
// Spec SHA-256: 2c1faa2685b4c0f98f11e66b4322100c13ef1a802da19b95c7be998b82655dc0

export const SPEC_ID = "org.v1";
export const SPEC_SHA256 = "2c1faa2685b4c0f98f11e66b4322100c13ef1a802da19b95c7be998b82655dc0";

/** A contract type, as the runtime tables describe it. */
export type SpecType =
  | "bool"
  | "u32"
  | "u64"
  | "i128"
  | "address"
  | "symbol"
  | "string"
  | "void"
  | { bytesN: number }
  | { vec: SpecType }
  | { option: SpecType }
  | { udt: string }
  | { tuple: SpecType[] };

export interface FieldSpec {
  /** Name in the contract. */
  name: string;
  /** Name in the SDK. */
  key: string;
  type: SpecType;
  /** u64 fields that hold Unix seconds are plain numbers in the SDK. */
  repr?: "number";
}

export interface StructSpec { kind: "struct"; name: string; fields: FieldSpec[] }
export interface EnumSpec { kind: "enum"; name: string; cases: { name: string; value: number }[] }
export interface UnionSpec { kind: "union"; name: string; cases: { name: string; types: SpecType[] }[] }
export type TypeSpec = StructSpec | EnumSpec | UnionSpec;
export interface FunctionSpec { name: string; inputs: FieldSpec[]; output: SpecType }
export interface EventSpec { name: string; topic: string; topics: FieldSpec[]; data: FieldSpec[] }

// Types
export type DeliveryStatus = "Submitted" | "Contestable" | "Escalated" | "Final";
export const DELIVERY_STATUS_VALUES: Readonly<Record<DeliveryStatus, number>> = Object.freeze({
  Submitted: 0,
  Contestable: 1,
  Escalated: 2,
  Final: 3,
});

export type PoStatus = "Pending" | "Approved" | "Active" | "Closed" | "Rejected" | "Cancelled";
export const PO_STATUS_VALUES: Readonly<Record<PoStatus, number>> = Object.freeze({
  Pending: 0,
  Approved: 1,
  Active: 2,
  Closed: 3,
  Rejected: 4,
  Cancelled: 5,
});

export interface Budget {
  active: boolean;
  allocated: bigint;
  available: bigint;
  id: number;
  nameHash: string;
  reserved: bigint;
  spent: bigint;
}

export interface Config {
  contestSecs: number;
  frozen: boolean;
  inspectionSecs: number;
  tiers: Tier[];
  token: string;
}

export interface Delivery {
  accepted: bigint[];
  claimed: bigint[];
  contestEndsAt: number | null;
  evidenceHash: string;
  inspectionEndsAt: number;
  number: number;
  poId: bigint;
  reviewHash: string | null;
  status: DeliveryStatus;
}

export interface Line {
  accepted: bigint;
  quantity: bigint;
  unitPrice: bigint;
}

export interface LineInput {
  quantity: bigint;
  unitPrice: bigint;
}

export interface PoInput {
  approvalExpiresAt: number;
  arbiter: string;
  budgetId: number;
  deliveryDeadline: number;
  lines: LineInput[];
  metadataHash: string;
  receiver: string;
  seller: string;
}

export interface PurchaseOrder {
  approvalExpiresAt: number;
  approvals: string[];
  approvalsNeeded: number;
  arbiter: string;
  budgetId: number;
  contestSecs: number;
  deliveryCount: number;
  deliveryDeadline: number;
  id: bigint;
  inspectionSecs: number;
  lines: Line[];
  metadataHash: string;
  paid: bigint;
  payout: string;
  pendingArbiter: string | null;
  receiver: string;
  refunded: bigint;
  requester: string;
  seller: string;
  status: PoStatus;
  total: bigint;
}

export interface Tier {
  approvals: number;
  maxAmount: bigint;
}

export interface Treasury {
  custody: bigint;
  unallocated: bigint;
}

export interface Withdrawal {
  amount: bigint;
  done: boolean;
  id: bigint;
  requestedBy: string;
  to: string;
}

// Errors
export const ERROR_CODES = Object.freeze({
  NotAuthorized: 1,
  RoleConflict: 2,
  LastAdmin: 3,
  InvalidRoles: 4,
  NotInitialized: 5,
  InvalidAmount: 20,
  InvalidLines: 21,
  InvalidTime: 22,
  InvalidTiers: 23,
  InvalidWindow: 24,
  InvalidAddress: 25,
  Overflow: 26,
  BudgetNotFound: 40,
  BudgetInactive: 41,
  InsufficientBudget: 42,
  InsufficientUnallocated: 43,
  WithdrawalNotFound: 44,
  WithdrawalDone: 45,
  Frozen: 46,
  PoNotFound: 60,
  WrongPoStatus: 61,
  ApprovalExpired: 62,
  AlreadyApproved: 63,
  AboveTopTier: 64,
  DeadlinePassed: 65,
  DeadlineNotPassed: 66,
  RefundTooLarge: 67,
  DeliveryNotFound: 80,
  WrongDeliveryStatus: 81,
  DeliveryUnresolved: 82,
  InvalidQuantities: 83,
  InspectionStillOpen: 84,
  ContestWindowClosed: 85,
  ArbiterMismatch: 86,
} as const);
export type ErrorName = keyof typeof ERROR_CODES;
export const ERROR_NAMES: Readonly<Record<number, ErrorName>> = Object.freeze({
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
});
export const ERROR_DOCS: Readonly<Record<ErrorName, string>> = Object.freeze({
  NotAuthorized: "The caller does not hold the role, or is not the party, this needs.",
  RoleConflict: "Two parties of one order would be the same person, or a member.",
  LastAdmin: "The change would leave the organization with no Admin.",
  InvalidRoles: "A role bit that does not exist.",
  NotInitialized: "The contract has no configuration. Cannot happen after deployment.",
  InvalidAmount: "",
  InvalidLines: "",
  InvalidTime: "",
  InvalidTiers: "",
  InvalidWindow: "",
  InvalidAddress: "",
  Overflow: "",
  BudgetNotFound: "",
  BudgetInactive: "",
  InsufficientBudget: "",
  InsufficientUnallocated: "",
  WithdrawalNotFound: "",
  WithdrawalDone: "",
  Frozen: "",
  PoNotFound: "",
  WrongPoStatus: "",
  ApprovalExpired: "",
  AlreadyApproved: "",
  AboveTopTier: "",
  DeadlinePassed: "",
  DeadlineNotPassed: "",
  RefundTooLarge: "",
  DeliveryNotFound: "",
  WrongDeliveryStatus: "",
  DeliveryUnresolved: "",
  InvalidQuantities: "",
  InspectionStillOpen: "",
  ContestWindowClosed: "",
  ArbiterMismatch: "",
});

// Events
export interface AcceptanceRaisedEvent {
  name: "acceptance_raised";
  poId: bigint;
  number: number;
  accepted: bigint[];
  version: number;
}
export interface ArbiterProposedEvent {
  name: "arbiter_proposed";
  poId: bigint;
  arbiter: string;
  version: number;
}
export interface ArbiterReplacedEvent {
  name: "arbiter_replaced";
  poId: bigint;
  arbiter: string;
  version: number;
}
export interface BudgetChangedEvent {
  name: "budget_changed";
  budgetId: number;
  allocated: bigint;
  available: bigint;
  reserved: bigint;
  spent: bigint;
  active: boolean;
  version: number;
}
export interface BudgetCreatedEvent {
  name: "budget_created";
  budgetId: number;
  nameHash: string;
  version: number;
}
export interface ConfigSetEvent {
  name: "config_set";
  inspectionSecs: number;
  contestSecs: number;
  version: number;
}
export interface DeadlineExtendedEvent {
  name: "deadline_extended";
  poId: bigint;
  deadline: number;
  version: number;
}
export interface DeliveryEscalatedEvent {
  name: "delivery_escalated";
  poId: bigint;
  number: number;
  version: number;
}
export interface DeliveryResolvedEvent {
  name: "delivery_resolved";
  poId: bigint;
  number: number;
  accepted: bigint[];
  version: number;
}
export interface DeliveryReviewedEvent {
  name: "delivery_reviewed";
  poId: bigint;
  number: number;
  accepted: bigint[];
  version: number;
}
export interface DeliverySubmittedEvent {
  name: "delivery_submitted";
  poId: bigint;
  number: number;
  claimed: bigint[];
  evidenceHash: string;
  version: number;
}
export interface DepositedEvent {
  name: "deposited";
  from: string;
  amount: bigint;
  unallocated: bigint;
  version: number;
}
export interface DisputeDroppedEvent {
  name: "dispute_dropped";
  poId: bigint;
  number: number;
  version: number;
}
export interface FrozenSetEvent {
  name: "frozen_set";
  frozen: boolean;
  version: number;
}
export interface MemberSetEvent {
  name: "member_set";
  member: string;
  roles: number;
  version: number;
}
export interface OrgInitializedEvent {
  name: "org_initialized";
  token: string;
  version: number;
}
export interface PaymentMadeEvent {
  name: "payment_made";
  poId: bigint;
  budgetId: number;
  number: number;
  to: string;
  amount: bigint;
  reserved: bigint;
  spent: bigint;
  version: number;
}
export interface PayoutSetEvent {
  name: "payout_set";
  poId: bigint;
  payout: string;
  version: number;
}
export interface PoAcknowledgedEvent {
  name: "po_acknowledged";
  poId: bigint;
  version: number;
}
export interface PoApprovedEvent {
  name: "po_approved";
  poId: bigint;
  approver: string;
  version: number;
}
export interface PoCancelledEvent {
  name: "po_cancelled";
  poId: bigint;
  budgetId: number;
  released: bigint;
  available: bigint;
  reserved: bigint;
  version: number;
}
export interface PoClosedEvent {
  name: "po_closed";
  poId: bigint;
  budgetId: number;
  released: bigint;
  available: bigint;
  reserved: bigint;
  version: number;
}
export interface PoRejectedEvent {
  name: "po_rejected";
  poId: bigint;
  approver: string;
  version: number;
}
export interface PoReservedEvent {
  name: "po_reserved";
  poId: bigint;
  budgetId: number;
  amount: bigint;
  available: bigint;
  reserved: bigint;
  version: number;
}
export interface PoSubmittedEvent {
  name: "po_submitted";
  poId: bigint;
  budgetId: number;
  requester: string;
  seller: string;
  total: bigint;
  metadataHash: string;
  version: number;
}
export interface ReceiverReassignedEvent {
  name: "receiver_reassigned";
  poId: bigint;
  receiver: string;
  version: number;
}
export interface ReconciledEvent {
  name: "reconciled";
  surplus: bigint;
  unallocated: bigint;
  version: number;
}
export interface RefundedEvent {
  name: "refunded";
  poId: bigint;
  budgetId: number;
  amount: bigint;
  available: bigint;
  spent: bigint;
  version: number;
}
export interface WithdrawalRequestedEvent {
  name: "withdrawal_requested";
  withdrawalId: bigint;
  to: string;
  amount: bigint;
  version: number;
}
export interface WithdrawnEvent {
  name: "withdrawn";
  withdrawalId: bigint;
  to: string;
  amount: bigint;
  unallocated: bigint;
  version: number;
}
export type OrgEvent = AcceptanceRaisedEvent | ArbiterProposedEvent | ArbiterReplacedEvent | BudgetChangedEvent | BudgetCreatedEvent | ConfigSetEvent | DeadlineExtendedEvent | DeliveryEscalatedEvent | DeliveryResolvedEvent | DeliveryReviewedEvent | DeliverySubmittedEvent | DepositedEvent | DisputeDroppedEvent | FrozenSetEvent | MemberSetEvent | OrgInitializedEvent | PaymentMadeEvent | PayoutSetEvent | PoAcknowledgedEvent | PoApprovedEvent | PoCancelledEvent | PoClosedEvent | PoRejectedEvent | PoReservedEvent | PoSubmittedEvent | ReceiverReassignedEvent | ReconciledEvent | RefundedEvent | WithdrawalRequestedEvent | WithdrawnEvent;
export type OrgEventName = OrgEvent["name"];

// Functions
export type OrgFunctionName = "accept_arbiter" | "acknowledge_po" | "allocate" | "approve_po" | "approve_withdrawal" | "budget" | "cancel_po" | "close_po" | "config" | "create_budget" | "deallocate" | "decline_po" | "delivery" | "deposit" | "drop_dispute" | "escalate" | "extend_deadline" | "member" | "po" | "propose_arbiter" | "raise_acceptance" | "reassign_receiver" | "reconcile" | "refund" | "reject_po" | "request_withdrawal" | "resolve" | "review_delivery" | "seller_close" | "set_budget_active" | "set_config" | "set_frozen" | "set_member" | "set_payout" | "submit_delivery" | "submit_po" | "treasury" | "withdrawal";

// Runtime tables
export const TYPES: Readonly<Record<string, TypeSpec>> = Object.freeze({
  Budget: {"kind":"struct","name":"Budget","fields":[{"name":"active","key":"active","type":"bool"},{"name":"allocated","key":"allocated","type":"i128"},{"name":"available","key":"available","type":"i128"},{"name":"id","key":"id","type":"u32"},{"name":"name_hash","key":"nameHash","type":{"bytesN":32}},{"name":"reserved","key":"reserved","type":"i128"},{"name":"spent","key":"spent","type":"i128"}]},
  Config: {"kind":"struct","name":"Config","fields":[{"name":"contest_secs","key":"contestSecs","type":"u64","repr":"number"},{"name":"frozen","key":"frozen","type":"bool"},{"name":"inspection_secs","key":"inspectionSecs","type":"u64","repr":"number"},{"name":"tiers","key":"tiers","type":{"vec":{"udt":"Tier"}}},{"name":"token","key":"token","type":"address"}]},
  Delivery: {"kind":"struct","name":"Delivery","fields":[{"name":"accepted","key":"accepted","type":{"vec":"u64"}},{"name":"claimed","key":"claimed","type":{"vec":"u64"}},{"name":"contest_ends_at","key":"contestEndsAt","type":{"option":"u64"},"repr":"number"},{"name":"evidence_hash","key":"evidenceHash","type":{"bytesN":32}},{"name":"inspection_ends_at","key":"inspectionEndsAt","type":"u64","repr":"number"},{"name":"number","key":"number","type":"u32"},{"name":"po_id","key":"poId","type":"u64"},{"name":"review_hash","key":"reviewHash","type":{"option":{"bytesN":32}}},{"name":"status","key":"status","type":{"udt":"DeliveryStatus"}}]},
  Line: {"kind":"struct","name":"Line","fields":[{"name":"accepted","key":"accepted","type":"u64"},{"name":"quantity","key":"quantity","type":"u64"},{"name":"unit_price","key":"unitPrice","type":"i128"}]},
  LineInput: {"kind":"struct","name":"LineInput","fields":[{"name":"quantity","key":"quantity","type":"u64"},{"name":"unit_price","key":"unitPrice","type":"i128"}]},
  PoInput: {"kind":"struct","name":"PoInput","fields":[{"name":"approval_expires_at","key":"approvalExpiresAt","type":"u64","repr":"number"},{"name":"arbiter","key":"arbiter","type":"address"},{"name":"budget_id","key":"budgetId","type":"u32"},{"name":"delivery_deadline","key":"deliveryDeadline","type":"u64","repr":"number"},{"name":"lines","key":"lines","type":{"vec":{"udt":"LineInput"}}},{"name":"metadata_hash","key":"metadataHash","type":{"bytesN":32}},{"name":"receiver","key":"receiver","type":"address"},{"name":"seller","key":"seller","type":"address"}]},
  PurchaseOrder: {"kind":"struct","name":"PurchaseOrder","fields":[{"name":"approval_expires_at","key":"approvalExpiresAt","type":"u64","repr":"number"},{"name":"approvals","key":"approvals","type":{"vec":"address"}},{"name":"approvals_needed","key":"approvalsNeeded","type":"u32"},{"name":"arbiter","key":"arbiter","type":"address"},{"name":"budget_id","key":"budgetId","type":"u32"},{"name":"contest_secs","key":"contestSecs","type":"u64","repr":"number"},{"name":"delivery_count","key":"deliveryCount","type":"u32"},{"name":"delivery_deadline","key":"deliveryDeadline","type":"u64","repr":"number"},{"name":"id","key":"id","type":"u64"},{"name":"inspection_secs","key":"inspectionSecs","type":"u64","repr":"number"},{"name":"lines","key":"lines","type":{"vec":{"udt":"Line"}}},{"name":"metadata_hash","key":"metadataHash","type":{"bytesN":32}},{"name":"paid","key":"paid","type":"i128"},{"name":"payout","key":"payout","type":"address"},{"name":"pending_arbiter","key":"pendingArbiter","type":{"option":"address"}},{"name":"receiver","key":"receiver","type":"address"},{"name":"refunded","key":"refunded","type":"i128"},{"name":"requester","key":"requester","type":"address"},{"name":"seller","key":"seller","type":"address"},{"name":"status","key":"status","type":{"udt":"PoStatus"}},{"name":"total","key":"total","type":"i128"}]},
  Tier: {"kind":"struct","name":"Tier","fields":[{"name":"approvals","key":"approvals","type":"u32"},{"name":"max_amount","key":"maxAmount","type":"i128"}]},
  Treasury: {"kind":"struct","name":"Treasury","fields":[{"name":"custody","key":"custody","type":"i128"},{"name":"unallocated","key":"unallocated","type":"i128"}]},
  Withdrawal: {"kind":"struct","name":"Withdrawal","fields":[{"name":"amount","key":"amount","type":"i128"},{"name":"done","key":"done","type":"bool"},{"name":"id","key":"id","type":"u64"},{"name":"requested_by","key":"requestedBy","type":"address"},{"name":"to","key":"to","type":"address"}]},
  DeliveryStatus: {"kind":"enum","name":"DeliveryStatus","cases":[{"name":"Submitted","value":0},{"name":"Contestable","value":1},{"name":"Escalated","value":2},{"name":"Final","value":3}]},
  PoStatus: {"kind":"enum","name":"PoStatus","cases":[{"name":"Pending","value":0},{"name":"Approved","value":1},{"name":"Active","value":2},{"name":"Closed","value":3},{"name":"Rejected","value":4},{"name":"Cancelled","value":5}]},
  DataKey: {"kind":"union","name":"DataKey","cases":[{"name":"Config","types":[]},{"name":"Treasury","types":[]},{"name":"AdminCount","types":[]},{"name":"NextBudgetId","types":[]},{"name":"NextPoId","types":[]},{"name":"NextWithdrawalId","types":[]},{"name":"Member","types":["address"]},{"name":"Budget","types":["u32"]},{"name":"Po","types":["u64"]},{"name":"Delivery","types":["u64","u32"]},{"name":"Withdrawal","types":["u64"]}]},
});

export const FUNCTIONS: Readonly<Record<OrgFunctionName, FunctionSpec>> = Object.freeze({
  accept_arbiter: {"name":"accept_arbiter","inputs":[{"name":"seller","key":"seller","type":"address"},{"name":"po_id","key":"poId","type":"u64"},{"name":"arbiter","key":"arbiter","type":"address"}],"output":"void"},
  acknowledge_po: {"name":"acknowledge_po","inputs":[{"name":"seller","key":"seller","type":"address"},{"name":"po_id","key":"poId","type":"u64"}],"output":"void"},
  allocate: {"name":"allocate","inputs":[{"name":"caller","key":"caller","type":"address"},{"name":"budget_id","key":"budgetId","type":"u32"},{"name":"amount","key":"amount","type":"i128"}],"output":"void"},
  approve_po: {"name":"approve_po","inputs":[{"name":"caller","key":"caller","type":"address"},{"name":"po_id","key":"poId","type":"u64"}],"output":"void"},
  approve_withdrawal: {"name":"approve_withdrawal","inputs":[{"name":"caller","key":"caller","type":"address"},{"name":"withdrawal_id","key":"withdrawalId","type":"u64"}],"output":"void"},
  budget: {"name":"budget","inputs":[{"name":"budget_id","key":"budgetId","type":"u32"}],"output":{"udt":"Budget"}},
  cancel_po: {"name":"cancel_po","inputs":[{"name":"caller","key":"caller","type":"address"},{"name":"po_id","key":"poId","type":"u64"}],"output":"void"},
  close_po: {"name":"close_po","inputs":[{"name":"caller","key":"caller","type":"address"},{"name":"po_id","key":"poId","type":"u64"}],"output":"void"},
  config: {"name":"config","inputs":[],"output":{"udt":"Config"}},
  create_budget: {"name":"create_budget","inputs":[{"name":"caller","key":"caller","type":"address"},{"name":"name_hash","key":"nameHash","type":{"bytesN":32}}],"output":"u32"},
  deallocate: {"name":"deallocate","inputs":[{"name":"caller","key":"caller","type":"address"},{"name":"budget_id","key":"budgetId","type":"u32"},{"name":"amount","key":"amount","type":"i128"}],"output":"void"},
  decline_po: {"name":"decline_po","inputs":[{"name":"seller","key":"seller","type":"address"},{"name":"po_id","key":"poId","type":"u64"}],"output":"void"},
  delivery: {"name":"delivery","inputs":[{"name":"po_id","key":"poId","type":"u64"},{"name":"number","key":"number","type":"u32"}],"output":{"udt":"Delivery"}},
  deposit: {"name":"deposit","inputs":[{"name":"from","key":"from","type":"address"},{"name":"amount","key":"amount","type":"i128"}],"output":"void"},
  drop_dispute: {"name":"drop_dispute","inputs":[{"name":"seller","key":"seller","type":"address"},{"name":"po_id","key":"poId","type":"u64"}],"output":"void"},
  escalate: {"name":"escalate","inputs":[{"name":"seller","key":"seller","type":"address"},{"name":"po_id","key":"poId","type":"u64"}],"output":"void"},
  extend_deadline: {"name":"extend_deadline","inputs":[{"name":"caller","key":"caller","type":"address"},{"name":"po_id","key":"poId","type":"u64"},{"name":"deadline","key":"deadline","type":"u64","repr":"number"}],"output":"void"},
  member: {"name":"member","inputs":[{"name":"member","key":"member","type":"address"}],"output":"u32"},
  po: {"name":"po","inputs":[{"name":"po_id","key":"poId","type":"u64"}],"output":{"udt":"PurchaseOrder"}},
  propose_arbiter: {"name":"propose_arbiter","inputs":[{"name":"caller","key":"caller","type":"address"},{"name":"po_id","key":"poId","type":"u64"},{"name":"arbiter","key":"arbiter","type":"address"}],"output":"void"},
  raise_acceptance: {"name":"raise_acceptance","inputs":[{"name":"caller","key":"caller","type":"address"},{"name":"po_id","key":"poId","type":"u64"},{"name":"accepted","key":"accepted","type":{"vec":"u64"}}],"output":"void"},
  reassign_receiver: {"name":"reassign_receiver","inputs":[{"name":"caller","key":"caller","type":"address"},{"name":"po_id","key":"poId","type":"u64"},{"name":"receiver","key":"receiver","type":"address"}],"output":"void"},
  reconcile: {"name":"reconcile","inputs":[],"output":"i128"},
  refund: {"name":"refund","inputs":[{"name":"seller","key":"seller","type":"address"},{"name":"po_id","key":"poId","type":"u64"},{"name":"amount","key":"amount","type":"i128"}],"output":"void"},
  reject_po: {"name":"reject_po","inputs":[{"name":"caller","key":"caller","type":"address"},{"name":"po_id","key":"poId","type":"u64"}],"output":"void"},
  request_withdrawal: {"name":"request_withdrawal","inputs":[{"name":"caller","key":"caller","type":"address"},{"name":"to","key":"to","type":"address"},{"name":"amount","key":"amount","type":"i128"}],"output":"u64"},
  resolve: {"name":"resolve","inputs":[{"name":"arbiter","key":"arbiter","type":"address"},{"name":"po_id","key":"poId","type":"u64"},{"name":"accepted","key":"accepted","type":{"vec":"u64"}},{"name":"ruling_hash","key":"rulingHash","type":{"bytesN":32}}],"output":"void"},
  review_delivery: {"name":"review_delivery","inputs":[{"name":"receiver","key":"receiver","type":"address"},{"name":"po_id","key":"poId","type":"u64"},{"name":"accepted","key":"accepted","type":{"vec":"u64"}},{"name":"review_hash","key":"reviewHash","type":{"bytesN":32}}],"output":"void"},
  seller_close: {"name":"seller_close","inputs":[{"name":"seller","key":"seller","type":"address"},{"name":"po_id","key":"poId","type":"u64"}],"output":"void"},
  set_budget_active: {"name":"set_budget_active","inputs":[{"name":"caller","key":"caller","type":"address"},{"name":"budget_id","key":"budgetId","type":"u32"},{"name":"active","key":"active","type":"bool"}],"output":"void"},
  set_config: {"name":"set_config","inputs":[{"name":"caller","key":"caller","type":"address"},{"name":"tiers","key":"tiers","type":{"vec":{"udt":"Tier"}}},{"name":"inspection_secs","key":"inspectionSecs","type":"u64","repr":"number"},{"name":"contest_secs","key":"contestSecs","type":"u64","repr":"number"}],"output":"void"},
  set_frozen: {"name":"set_frozen","inputs":[{"name":"caller","key":"caller","type":"address"},{"name":"frozen","key":"frozen","type":"bool"}],"output":"void"},
  set_member: {"name":"set_member","inputs":[{"name":"caller","key":"caller","type":"address"},{"name":"member","key":"member","type":"address"},{"name":"roles","key":"roles","type":"u32"}],"output":"void"},
  set_payout: {"name":"set_payout","inputs":[{"name":"seller","key":"seller","type":"address"},{"name":"po_id","key":"poId","type":"u64"},{"name":"payout","key":"payout","type":"address"}],"output":"void"},
  submit_delivery: {"name":"submit_delivery","inputs":[{"name":"seller","key":"seller","type":"address"},{"name":"po_id","key":"poId","type":"u64"},{"name":"claimed","key":"claimed","type":{"vec":"u64"}},{"name":"evidence_hash","key":"evidenceHash","type":{"bytesN":32}}],"output":"u32"},
  submit_po: {"name":"submit_po","inputs":[{"name":"caller","key":"caller","type":"address"},{"name":"input","key":"input","type":{"udt":"PoInput"}}],"output":"u64"},
  treasury: {"name":"treasury","inputs":[],"output":{"udt":"Treasury"}},
  withdrawal: {"name":"withdrawal","inputs":[{"name":"withdrawal_id","key":"withdrawalId","type":"u64"}],"output":{"udt":"Withdrawal"}},
});

export const EVENTS: Readonly<Record<OrgEventName, EventSpec>> = Object.freeze({
  acceptance_raised: {"name":"AcceptanceRaised","topic":"acceptance_raised","topics":[{"name":"po_id","key":"poId","type":"u64"},{"name":"number","key":"number","type":"u32"}],"data":[{"name":"accepted","key":"accepted","type":{"vec":"u64"}},{"name":"version","key":"version","type":"u32"}]},
  arbiter_proposed: {"name":"ArbiterProposed","topic":"arbiter_proposed","topics":[{"name":"po_id","key":"poId","type":"u64"}],"data":[{"name":"arbiter","key":"arbiter","type":"address"},{"name":"version","key":"version","type":"u32"}]},
  arbiter_replaced: {"name":"ArbiterReplaced","topic":"arbiter_replaced","topics":[{"name":"po_id","key":"poId","type":"u64"}],"data":[{"name":"arbiter","key":"arbiter","type":"address"},{"name":"version","key":"version","type":"u32"}]},
  budget_changed: {"name":"BudgetChanged","topic":"budget_changed","topics":[{"name":"budget_id","key":"budgetId","type":"u32"}],"data":[{"name":"allocated","key":"allocated","type":"i128"},{"name":"available","key":"available","type":"i128"},{"name":"reserved","key":"reserved","type":"i128"},{"name":"spent","key":"spent","type":"i128"},{"name":"active","key":"active","type":"bool"},{"name":"version","key":"version","type":"u32"}]},
  budget_created: {"name":"BudgetCreated","topic":"budget_created","topics":[{"name":"budget_id","key":"budgetId","type":"u32"}],"data":[{"name":"name_hash","key":"nameHash","type":{"bytesN":32}},{"name":"version","key":"version","type":"u32"}]},
  config_set: {"name":"ConfigSet","topic":"config_set","topics":[],"data":[{"name":"inspection_secs","key":"inspectionSecs","type":"u64","repr":"number"},{"name":"contest_secs","key":"contestSecs","type":"u64","repr":"number"},{"name":"version","key":"version","type":"u32"}]},
  deadline_extended: {"name":"DeadlineExtended","topic":"deadline_extended","topics":[{"name":"po_id","key":"poId","type":"u64"}],"data":[{"name":"deadline","key":"deadline","type":"u64","repr":"number"},{"name":"version","key":"version","type":"u32"}]},
  delivery_escalated: {"name":"DeliveryEscalated","topic":"delivery_escalated","topics":[{"name":"po_id","key":"poId","type":"u64"},{"name":"number","key":"number","type":"u32"}],"data":[{"name":"version","key":"version","type":"u32"}]},
  delivery_resolved: {"name":"DeliveryResolved","topic":"delivery_resolved","topics":[{"name":"po_id","key":"poId","type":"u64"},{"name":"number","key":"number","type":"u32"}],"data":[{"name":"accepted","key":"accepted","type":{"vec":"u64"}},{"name":"version","key":"version","type":"u32"}]},
  delivery_reviewed: {"name":"DeliveryReviewed","topic":"delivery_reviewed","topics":[{"name":"po_id","key":"poId","type":"u64"},{"name":"number","key":"number","type":"u32"}],"data":[{"name":"accepted","key":"accepted","type":{"vec":"u64"}},{"name":"version","key":"version","type":"u32"}]},
  delivery_submitted: {"name":"DeliverySubmitted","topic":"delivery_submitted","topics":[{"name":"po_id","key":"poId","type":"u64"},{"name":"number","key":"number","type":"u32"}],"data":[{"name":"claimed","key":"claimed","type":{"vec":"u64"}},{"name":"evidence_hash","key":"evidenceHash","type":{"bytesN":32}},{"name":"version","key":"version","type":"u32"}]},
  deposited: {"name":"Deposited","topic":"deposited","topics":[{"name":"from","key":"from","type":"address"}],"data":[{"name":"amount","key":"amount","type":"i128"},{"name":"unallocated","key":"unallocated","type":"i128"},{"name":"version","key":"version","type":"u32"}]},
  dispute_dropped: {"name":"DisputeDropped","topic":"dispute_dropped","topics":[{"name":"po_id","key":"poId","type":"u64"},{"name":"number","key":"number","type":"u32"}],"data":[{"name":"version","key":"version","type":"u32"}]},
  frozen_set: {"name":"FrozenSet","topic":"frozen_set","topics":[],"data":[{"name":"frozen","key":"frozen","type":"bool"},{"name":"version","key":"version","type":"u32"}]},
  member_set: {"name":"MemberSet","topic":"member_set","topics":[{"name":"member","key":"member","type":"address"}],"data":[{"name":"roles","key":"roles","type":"u32"},{"name":"version","key":"version","type":"u32"}]},
  org_initialized: {"name":"OrgInitialized","topic":"org_initialized","topics":[],"data":[{"name":"token","key":"token","type":"address"},{"name":"version","key":"version","type":"u32"}]},
  payment_made: {"name":"PaymentMade","topic":"payment_made","topics":[{"name":"po_id","key":"poId","type":"u64"},{"name":"budget_id","key":"budgetId","type":"u32"}],"data":[{"name":"number","key":"number","type":"u32"},{"name":"to","key":"to","type":"address"},{"name":"amount","key":"amount","type":"i128"},{"name":"reserved","key":"reserved","type":"i128"},{"name":"spent","key":"spent","type":"i128"},{"name":"version","key":"version","type":"u32"}]},
  payout_set: {"name":"PayoutSet","topic":"payout_set","topics":[{"name":"po_id","key":"poId","type":"u64"}],"data":[{"name":"payout","key":"payout","type":"address"},{"name":"version","key":"version","type":"u32"}]},
  po_acknowledged: {"name":"PoAcknowledged","topic":"po_acknowledged","topics":[{"name":"po_id","key":"poId","type":"u64"}],"data":[{"name":"version","key":"version","type":"u32"}]},
  po_approved: {"name":"PoApproved","topic":"po_approved","topics":[{"name":"po_id","key":"poId","type":"u64"},{"name":"approver","key":"approver","type":"address"}],"data":[{"name":"version","key":"version","type":"u32"}]},
  po_cancelled: {"name":"PoCancelled","topic":"po_cancelled","topics":[{"name":"po_id","key":"poId","type":"u64"},{"name":"budget_id","key":"budgetId","type":"u32"}],"data":[{"name":"released","key":"released","type":"i128"},{"name":"available","key":"available","type":"i128"},{"name":"reserved","key":"reserved","type":"i128"},{"name":"version","key":"version","type":"u32"}]},
  po_closed: {"name":"PoClosed","topic":"po_closed","topics":[{"name":"po_id","key":"poId","type":"u64"},{"name":"budget_id","key":"budgetId","type":"u32"}],"data":[{"name":"released","key":"released","type":"i128"},{"name":"available","key":"available","type":"i128"},{"name":"reserved","key":"reserved","type":"i128"},{"name":"version","key":"version","type":"u32"}]},
  po_rejected: {"name":"PoRejected","topic":"po_rejected","topics":[{"name":"po_id","key":"poId","type":"u64"}],"data":[{"name":"approver","key":"approver","type":"address"},{"name":"version","key":"version","type":"u32"}]},
  po_reserved: {"name":"PoReserved","topic":"po_reserved","topics":[{"name":"po_id","key":"poId","type":"u64"},{"name":"budget_id","key":"budgetId","type":"u32"}],"data":[{"name":"amount","key":"amount","type":"i128"},{"name":"available","key":"available","type":"i128"},{"name":"reserved","key":"reserved","type":"i128"},{"name":"version","key":"version","type":"u32"}]},
  po_submitted: {"name":"PoSubmitted","topic":"po_submitted","topics":[{"name":"po_id","key":"poId","type":"u64"},{"name":"budget_id","key":"budgetId","type":"u32"}],"data":[{"name":"requester","key":"requester","type":"address"},{"name":"seller","key":"seller","type":"address"},{"name":"total","key":"total","type":"i128"},{"name":"metadata_hash","key":"metadataHash","type":{"bytesN":32}},{"name":"version","key":"version","type":"u32"}]},
  receiver_reassigned: {"name":"ReceiverReassigned","topic":"receiver_reassigned","topics":[{"name":"po_id","key":"poId","type":"u64"}],"data":[{"name":"receiver","key":"receiver","type":"address"},{"name":"version","key":"version","type":"u32"}]},
  reconciled: {"name":"Reconciled","topic":"reconciled","topics":[],"data":[{"name":"surplus","key":"surplus","type":"i128"},{"name":"unallocated","key":"unallocated","type":"i128"},{"name":"version","key":"version","type":"u32"}]},
  refunded: {"name":"Refunded","topic":"refunded","topics":[{"name":"po_id","key":"poId","type":"u64"},{"name":"budget_id","key":"budgetId","type":"u32"}],"data":[{"name":"amount","key":"amount","type":"i128"},{"name":"available","key":"available","type":"i128"},{"name":"spent","key":"spent","type":"i128"},{"name":"version","key":"version","type":"u32"}]},
  withdrawal_requested: {"name":"WithdrawalRequested","topic":"withdrawal_requested","topics":[{"name":"withdrawal_id","key":"withdrawalId","type":"u64"}],"data":[{"name":"to","key":"to","type":"address"},{"name":"amount","key":"amount","type":"i128"},{"name":"version","key":"version","type":"u32"}]},
  withdrawn: {"name":"Withdrawn","topic":"withdrawn","topics":[{"name":"withdrawal_id","key":"withdrawalId","type":"u64"}],"data":[{"name":"to","key":"to","type":"address"},{"name":"amount","key":"amount","type":"i128"},{"name":"unallocated","key":"unallocated","type":"i128"},{"name":"version","key":"version","type":"u32"}]},
});

export const ERRORS: readonly { name: ErrorName; value: number }[] = Object.freeze([
  { name: "NotAuthorized", value: 1 },
  { name: "RoleConflict", value: 2 },
  { name: "LastAdmin", value: 3 },
  { name: "InvalidRoles", value: 4 },
  { name: "NotInitialized", value: 5 },
  { name: "InvalidAmount", value: 20 },
  { name: "InvalidLines", value: 21 },
  { name: "InvalidTime", value: 22 },
  { name: "InvalidTiers", value: 23 },
  { name: "InvalidWindow", value: 24 },
  { name: "InvalidAddress", value: 25 },
  { name: "Overflow", value: 26 },
  { name: "BudgetNotFound", value: 40 },
  { name: "BudgetInactive", value: 41 },
  { name: "InsufficientBudget", value: 42 },
  { name: "InsufficientUnallocated", value: 43 },
  { name: "WithdrawalNotFound", value: 44 },
  { name: "WithdrawalDone", value: 45 },
  { name: "Frozen", value: 46 },
  { name: "PoNotFound", value: 60 },
  { name: "WrongPoStatus", value: 61 },
  { name: "ApprovalExpired", value: 62 },
  { name: "AlreadyApproved", value: 63 },
  { name: "AboveTopTier", value: 64 },
  { name: "DeadlinePassed", value: 65 },
  { name: "DeadlineNotPassed", value: 66 },
  { name: "RefundTooLarge", value: 67 },
  { name: "DeliveryNotFound", value: 80 },
  { name: "WrongDeliveryStatus", value: 81 },
  { name: "DeliveryUnresolved", value: 82 },
  { name: "InvalidQuantities", value: 83 },
  { name: "InspectionStillOpen", value: 84 },
  { name: "ContestWindowClosed", value: 85 },
  { name: "ArbiterMismatch", value: 86 },
]);
