import type {
  Address,
  Budget,
  Delivery,
  Hash,
  OrgConfig,
  PoInput,
  PurchaseOrder,
  Role,
  Tier,
  Treasury,
  Withdrawal,
} from "./types.ts";

/** A built transaction. Nothing is sent until the user signs in their own wallet. */
export interface TxHandle<T> {
  /** Unsigned transaction, ready for the wallet. */
  xdr: string;
  /** Result predicted by simulation. Not proof that it happened. */
  simulated: T;
}

/**
 * One organization's contract. The real client and MockOrgClient both implement this.
 * Draft until C-03.
 */
export interface OrgClient {
  // Views
  config(): Promise<OrgConfig>;
  treasury(): Promise<Treasury>;
  member(member: Address): Promise<Role[]>;
  budget(budgetId: number): Promise<Budget>;
  po(poId: bigint): Promise<PurchaseOrder>;
  delivery(poId: bigint, number: number): Promise<Delivery>;
  withdrawal(withdrawalId: bigint): Promise<Withdrawal>;

  // Actions
  deposit(from: Address, amount: bigint): Promise<TxHandle<void>>;
  requestWithdrawal(caller: Address, to: Address, amount: bigint): Promise<TxHandle<bigint>>;
  approveWithdrawal(caller: Address, withdrawalId: bigint): Promise<TxHandle<void>>;
  reconcile(): Promise<TxHandle<bigint>>;
  createBudget(caller: Address, nameHash: Hash): Promise<TxHandle<number>>;
  allocate(caller: Address, budgetId: number, amount: bigint): Promise<TxHandle<void>>;
  deallocate(caller: Address, budgetId: number, amount: bigint): Promise<TxHandle<void>>;
  setBudgetActive(caller: Address, budgetId: number, active: boolean): Promise<TxHandle<void>>;
  setMember(caller: Address, member: Address, roles: Role[]): Promise<TxHandle<void>>;
  setConfig(
    caller: Address,
    tiers: Tier[],
    inspectionSecs: number,
    contestSecs: number,
  ): Promise<TxHandle<void>>;
  setFrozen(caller: Address, frozen: boolean): Promise<TxHandle<void>>;
  submitPo(caller: Address, input: PoInput): Promise<TxHandle<bigint>>;
  approvePo(caller: Address, poId: bigint): Promise<TxHandle<void>>;
  rejectPo(caller: Address, poId: bigint): Promise<TxHandle<void>>;
  cancelPo(caller: Address, poId: bigint): Promise<TxHandle<void>>;
  acknowledgePo(seller: Address, poId: bigint): Promise<TxHandle<void>>;
  declinePo(seller: Address, poId: bigint): Promise<TxHandle<void>>;
  extendDeadline(caller: Address, poId: bigint, deadline: number): Promise<TxHandle<void>>;
  setPayout(seller: Address, poId: bigint, payout: Address): Promise<TxHandle<void>>;
  closePo(caller: Address, poId: bigint): Promise<TxHandle<void>>;
  sellerClose(seller: Address, poId: bigint): Promise<TxHandle<void>>;
  refund(seller: Address, poId: bigint, amount: bigint): Promise<TxHandle<void>>;
  reassignReceiver(caller: Address, poId: bigint, receiver: Address): Promise<TxHandle<void>>;
  submitDelivery(
    seller: Address,
    poId: bigint,
    claimed: bigint[],
    evidenceHash: Hash,
  ): Promise<TxHandle<number>>;
  reviewDelivery(
    receiver: Address,
    poId: bigint,
    accepted: bigint[],
    reviewHash: Hash,
  ): Promise<TxHandle<void>>;
  escalate(seller: Address, poId: bigint): Promise<TxHandle<void>>;
  resolve(
    arbiter: Address,
    poId: bigint,
    accepted: bigint[],
    rulingHash: Hash,
  ): Promise<TxHandle<void>>;
  raiseAcceptance(caller: Address, poId: bigint, accepted: bigint[]): Promise<TxHandle<void>>;
  dropDispute(seller: Address, poId: bigint): Promise<TxHandle<void>>;
  proposeArbiter(caller: Address, poId: bigint, arbiter: Address): Promise<TxHandle<void>>;
  acceptArbiter(seller: Address, poId: bigint, arbiter: Address): Promise<TxHandle<void>>;
}
