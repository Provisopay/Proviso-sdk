/**
 * Data models shared by the SDK, API and web app.
 * They mirror contracts/org/src/types.rs. Draft until the interface is frozen (C-03).
 * Amounts are bigint in the token's smallest unit. Times are Unix seconds.
 */
export type Address = string;
/** 32 bytes as lowercase hex. */
export type Hash = string;

export const ROLES = {
  admin: 1,
  finance: 2,
  requester: 4,
  approver: 8,
  receiver: 16,
} as const;
export type Role = keyof typeof ROLES;

export type PoStatus = "Pending" | "Approved" | "Active" | "Closed" | "Rejected" | "Cancelled";
export type DeliveryStatus = "Submitted" | "Contestable" | "Escalated" | "Final";

export interface Tier {
  maxAmount: bigint;
  approvals: number;
}

export interface OrgConfig {
  token: Address;
  tiers: Tier[];
  inspectionSecs: number;
  contestSecs: number;
  frozen: boolean;
}

export interface Treasury {
  unallocated: bigint;
  custody: bigint;
}

export interface Budget {
  id: number;
  nameHash: Hash;
  allocated: bigint;
  available: bigint;
  reserved: bigint;
  spent: bigint;
  active: boolean;
}

export interface LineInput {
  quantity: bigint;
  unitPrice: bigint;
}

export interface Line extends LineInput {
  accepted: bigint;
}

export interface PoInput {
  budgetId: number;
  receiver: Address;
  seller: Address;
  arbiter: Address;
  lines: LineInput[];
  approvalExpiresAt: number;
  deliveryDeadline: number;
  metadataHash: Hash;
}

export interface PurchaseOrder {
  id: bigint;
  budgetId: number;
  requester: Address;
  receiver: Address;
  seller: Address;
  payout: Address;
  arbiter: Address;
  pendingArbiter: Address | null;
  lines: Line[];
  total: bigint;
  paid: bigint;
  refunded: bigint;
  approvalsNeeded: number;
  approvals: Address[];
  approvalExpiresAt: number;
  deliveryDeadline: number;
  inspectionSecs: number;
  contestSecs: number;
  metadataHash: Hash;
  status: PoStatus;
  deliveryCount: number;
}

export interface Delivery {
  poId: bigint;
  number: number;
  claimed: bigint[];
  accepted: bigint[];
  evidenceHash: Hash;
  reviewHash: Hash | null;
  inspectionEndsAt: number;
  contestEndsAt: number | null;
  status: DeliveryStatus;
}

export interface Withdrawal {
  id: bigint;
  to: Address;
  amount: bigint;
  requestedBy: Address;
  done: boolean;
}

/** Private details. Stored by the API. Only their hash goes on-chain. */
export interface OrderMetadata {
  version: 1;
  /** 32 random bytes as hex. Stops people guessing short descriptions. */
  salt: Hash;
  title: string;
  lines: { description: string }[];
  notes: string;
  documents: { sha256: Hash }[];
}
