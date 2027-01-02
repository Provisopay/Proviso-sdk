import { ERROR_CODES } from "../generated/org.ts";
import { type Address, type PurchaseOrder, ROLES, type Tier } from "../types.ts";
import {
  EVENT_VERSION,
  emit,
  fail,
  MAX_APPROVALS,
  MAX_TIERS,
  MAX_WINDOW_SECS,
  MIN_WINDOW_SECS,
  type MockState,
  memberRoles,
} from "./state.ts";

// LOCKED. Task: S-04 (issue #17). Members, rules and freeze, and every role check the
// other mock parts reuse. Mirrors contracts/org/src/org and roles.rs line for line:
// the order of checks decides which error a call with several problems gets.

const ALL_ROLES = Object.values(ROLES).reduce((sum, bit) => sum | bit, 0);

export function hasRole(state: MockState, member: Address, roles: number): boolean {
  return (memberRoles(state, member) & roles) === roles;
}

export function isMember(state: MockState, address: Address): boolean {
  return memberRoles(state, address) !== 0;
}

export function requireRole(state: MockState, member: Address, roles: number): void {
  if (!hasRole(state, member, roles)) fail(ERROR_CODES.NotAuthorized);
}

export function requireNotMember(state: MockState, address: Address): void {
  if (isMember(state, address)) fail(ERROR_CODES.RoleConflict);
}

export function validateRoles(roles: number): void {
  if (!Number.isInteger(roles) || roles < 0 || (roles & ~ALL_ROLES) !== 0) {
    fail(ERROR_CODES.InvalidRoles);
  }
}

export function checkOutsideParties(state: MockState, seller: Address, arbiter: Address): void {
  if (seller === arbiter) fail(ERROR_CODES.RoleConflict);
  if (seller === state.contract || arbiter === state.contract) fail(ERROR_CODES.InvalidAddress);
  requireNotMember(state, seller);
  requireNotMember(state, arbiter);
}

export function checkReceiver(state: MockState, po: PurchaseOrder, receiver: Address): void {
  requireRole(state, receiver, ROLES.receiver);
  if (
    receiver === po.requester ||
    receiver === po.seller ||
    receiver === po.arbiter ||
    po.approvals.includes(receiver)
  ) {
    fail(ERROR_CODES.RoleConflict);
  }
}

export function checkApprover(state: MockState, po: PurchaseOrder, approver: Address): void {
  requireRole(state, approver, ROLES.approver);
  if (approver === po.requester || approver === po.receiver) fail(ERROR_CODES.RoleConflict);
}

export function liveApprovals(state: MockState, po: PurchaseOrder): number {
  return po.approvals.filter((a) => hasRole(state, a, ROLES.approver)).length;
}

export function checkNewArbiter(state: MockState, seller: Address, arbiter: Address): void {
  if (seller === arbiter) fail(ERROR_CODES.RoleConflict);
  if (arbiter === state.contract) fail(ERROR_CODES.InvalidAddress);
  requireNotMember(state, arbiter);
}

export function requireParty(caller: Address, party: Address): void {
  if (caller !== party) fail(ERROR_CODES.NotAuthorized);
}

export function validateTiers(tiers: readonly Tier[]): void {
  if (tiers.length === 0 || tiers.length > MAX_TIERS) fail(ERROR_CODES.InvalidTiers);
  let last = 0n;
  for (const tier of tiers) {
    if (tier.maxAmount <= last) fail(ERROR_CODES.InvalidTiers);
    if (tier.approvals === 0 || tier.approvals > MAX_APPROVALS) fail(ERROR_CODES.InvalidTiers);
    last = tier.maxAmount;
  }
}

export function validateWindows(inspectionSecs: number, contestSecs: number): void {
  for (const secs of [inspectionSecs, contestSecs]) {
    if (secs < MIN_WINDOW_SECS || secs > MAX_WINDOW_SECS) fail(ERROR_CODES.InvalidWindow);
  }
}

export interface InitInput {
  admin: Address;
  token: Address;
  tiers: Tier[];
  inspectionSecs: number;
  contestSecs: number;
}

/** The constructor. Runs once, on an empty state. */
export function init(state: MockState, input: InitInput): void {
  validateTiers(input.tiers);
  validateWindows(input.inspectionSecs, input.contestSecs);
  if (input.admin === state.contract || input.token === state.contract) {
    fail(ERROR_CODES.InvalidAddress);
  }
  state.config = {
    token: input.token,
    tiers: input.tiers.map((t) => ({ ...t })),
    inspectionSecs: input.inspectionSecs,
    contestSecs: input.contestSecs,
    frozen: false,
  };
  state.treasury = { unallocated: 0n, custody: 0n };
  state.members.set(input.admin, ROLES.admin);
  state.adminCount = 1;
  emit(state, { name: "org_initialized", token: input.token, version: EVENT_VERSION });
}

export function setConfig(
  state: MockState,
  caller: Address,
  tiers: Tier[],
  inspectionSecs: number,
  contestSecs: number,
): void {
  requireRole(state, caller, ROLES.admin);
  validateTiers(tiers);
  validateWindows(inspectionSecs, contestSecs);
  state.config = {
    ...state.config,
    tiers: tiers.map((t) => ({ ...t })),
    inspectionSecs,
    contestSecs,
  };
  emit(state, { name: "config_set", inspectionSecs, contestSecs, version: EVENT_VERSION });
}

export function setFrozen(state: MockState, caller: Address, frozen: boolean): void {
  requireRole(state, caller, ROLES.admin);
  state.config = { ...state.config, frozen };
  emit(state, { name: "frozen_set", frozen, version: EVENT_VERSION });
}

export function setMember(state: MockState, caller: Address, member: Address, roles: number): void {
  requireRole(state, caller, ROLES.admin);
  validateRoles(roles);
  if (member === state.contract) fail(ERROR_CODES.InvalidAddress);
  const old = memberRoles(state, member);
  const wasAdmin = (old & ROLES.admin) !== 0;
  const isAdmin = (roles & ROLES.admin) !== 0;
  let admins = state.adminCount;
  if (wasAdmin && !isAdmin) {
    if (admins <= 1) fail(ERROR_CODES.LastAdmin);
    admins -= 1;
  } else if (!wasAdmin && isAdmin) {
    admins += 1;
  }
  state.adminCount = admins;
  if (roles === 0) state.members.delete(member);
  else state.members.set(member, roles);
  emit(state, { name: "member_set", member, roles, version: EVENT_VERSION });
}
