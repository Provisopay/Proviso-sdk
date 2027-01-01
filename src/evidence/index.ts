import type { Hash } from "../types.ts";

// Design: ARCHITECTURE.md section 3.1. New proof types never need a contract change.

export interface EvidenceRecord {
  kind: string;
  sha256: Hash;
}

export interface EvidenceView {
  label: string;
  url?: string;
}

export interface EvidenceAdapter {
  kind: string;
  prepare(input: unknown): Promise<{ sha256: Hash; files: File[] }>;
  render(evidence: EvidenceRecord): EvidenceView;
}
