import { notImplemented } from "../not-implemented.ts";
import type { Hash, OrderMetadata } from "../types.ts";

// LOCKED. Task: S-07. RFC 8785 canonical JSON, then SHA-256.

export async function metadataHash(_metadata: OrderMetadata): Promise<Hash> {
  return notImplemented("S-07");
}
