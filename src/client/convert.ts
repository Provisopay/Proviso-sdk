import { type Address, ROLES, type Role } from "../types.ts";

// Task: S-02. Small conversions between contract values and SDK values that the spec
// tables cannot express: role bits and role names.

const ROLE_NAMES = Object.keys(ROLES) as Role[];
const ALL_BITS = ROLE_NAMES.reduce((sum, r) => sum | ROLES[r], 0);

/** Role names for a contract bit set. Unknown bits are an error, never dropped. */
export function rolesFromBits(bits: number): Role[] {
  if (!Number.isInteger(bits) || bits < 0 || (bits & ~ALL_BITS) !== 0) {
    throw new RangeError(`Unknown role bits ${bits}.`);
  }
  return ROLE_NAMES.filter((r) => (bits & ROLES[r]) !== 0);
}

/** Contract bit set for role names. A repeated name counts once. */
export function bitsFromRoles(roles: readonly Role[]): number {
  let bits = 0;
  for (const r of roles) {
    if (!Object.hasOwn(ROLES, r)) throw new RangeError(`Unknown role ${String(r)}.`);
    bits |= ROLES[r];
  }
  return bits;
}

/** True for a well-formed account or contract address. */
export function isAddress(value: unknown): value is Address {
  return typeof value === "string" && /^[GC][A-Z2-7]{55}$/.test(value);
}
