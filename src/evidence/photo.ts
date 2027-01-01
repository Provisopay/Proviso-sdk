/**
 * Photo evidence adapter. Task: S-11. Requirement DEL-8.
 *
 * A seller attaches one or more photos to a delivery claim. Only the hash goes on-chain,
 * so anyone holding the same files can recheck it later. No upload, camera, resizing or
 * editing happens here: the files are hashed exactly as given.
 *
 * ## Hash format (version 1)
 *
 * Anyone can recompute the evidence hash with any SHA-256 tool:
 *
 * 1. For each file, in the order the seller gave them, compute the SHA-256 of its bytes
 *    and write it as 64 lowercase hex characters.
 * 2. Build this text, one line per file, with `\n` line endings and no trailing spaces:
 *
 *        proviso-photo-evidence-v1
 *        <file count>
 *        <sha256 hex> <byte length>
 *        <sha256 hex> <byte length>
 *        ...
 *
 * 3. The evidence hash is the SHA-256 of that text encoded as UTF-8, as lowercase hex.
 *
 * Order matters: swapping two photos changes the hash. Changing one byte of any photo
 * changes its line and therefore the hash. The manifest text is returned as well, so
 * a reviewer can check each photo one by one.
 *
 * ## Privacy
 *
 * Photos often carry location and time data inside the file. This adapter does not
 * remove it, because any change would change the hash. The label warns about it, and
 * the screen should warn the seller before they submit.
 */
import type { Hash } from "../types.ts";
import type { EvidenceAdapter, EvidenceRecord, EvidenceView } from "./index.ts";

export const PHOTO_EVIDENCE_KIND = "photo";
export const PHOTO_EVIDENCE_VERSION = "proviso-photo-evidence-v1";
/** One delivery claim may carry this many photos at most. */
export const MAX_PHOTOS = 10;
/** Each photo may be this large at most. */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export type PhotoFormat = "jpeg" | "png" | "webp";

export type PhotoErrorReason =
  | "not_a_list"
  | "no_photos"
  | "too_many"
  | "not_a_file"
  | "empty_file"
  | "too_large"
  | "unsupported_type"
  | "duplicate";

export class PhotoEvidenceError extends Error {
  readonly reason: PhotoErrorReason;
  /** Position of the offending photo in the list, starting at 1. Absent for list errors. */
  readonly position: number | undefined;

  constructor(reason: PhotoErrorReason, message: string, position?: number) {
    super(message);
    this.name = "PhotoEvidenceError";
    this.reason = reason;
    this.position = position;
  }
}

export interface PhotoEvidenceResult {
  sha256: Hash;
  files: File[];
  /** The text that was hashed. Lets a reviewer check each photo separately. */
  manifest: string;
  /** Per-photo details in the hashed order. */
  photos: { sha256: Hash; bytes: number; format: PhotoFormat }[];
  /** Ready to show. Mentions the count and the location-data warning. */
  label: string;
}

/** Reads the file's first bytes. The name and declared type are ignored on purpose. */
export function detectPhotoFormat(bytes: Uint8Array): PhotoFormat | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpeg";
  }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= png.length && png.every((value, i) => bytes[i] === value)) {
    return "png";
  }
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") {
    return "webp";
  }
  return null;
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}

async function sha256Hex(data: Uint8Array): Promise<Hash> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function describeCount(count: number): string {
  return count === 1 ? "1 photo" : `${count} photos`;
}

/**
 * Checks the photos and builds the evidence hash. Throws `PhotoEvidenceError` with the
 * position of the first photo that cannot be used. Nothing is changed or uploaded.
 */
export async function preparePhotos(input: unknown): Promise<PhotoEvidenceResult> {
  if (!Array.isArray(input)) {
    throw new PhotoEvidenceError("not_a_list", "Give the photos as a list of files.");
  }
  if (input.length === 0) {
    throw new PhotoEvidenceError("no_photos", "Add at least one photo of the delivery.");
  }
  if (input.length > MAX_PHOTOS) {
    throw new PhotoEvidenceError(
      "too_many",
      `A delivery can have at most ${MAX_PHOTOS} photos. ${input.length} were given.`,
    );
  }
  const files: File[] = [];
  const photos: PhotoEvidenceResult["photos"] = [];
  const seen = new Map<Hash, number>();
  for (const [index, item] of input.entries()) {
    const position = index + 1;
    if (!(item instanceof Blob)) {
      throw new PhotoEvidenceError("not_a_file", `Item ${position} is not a file.`, position);
    }
    if (item.size === 0) {
      throw new PhotoEvidenceError("empty_file", `Photo ${position} is empty.`, position);
    }
    if (item.size > MAX_PHOTO_BYTES) {
      const limit = MAX_PHOTO_BYTES / (1024 * 1024);
      throw new PhotoEvidenceError(
        "too_large",
        `Photo ${position} is larger than ${limit} MB. Take a smaller photo or lower the camera quality.`,
        position,
      );
    }
    const bytes = new Uint8Array(await item.arrayBuffer());
    const format = detectPhotoFormat(bytes);
    if (format === null) {
      throw new PhotoEvidenceError(
        "unsupported_type",
        `Photo ${position} is not a JPEG, PNG or WebP image. The file's contents are checked, not its name.`,
        position,
      );
    }
    const sha256 = await sha256Hex(bytes);
    const earlier = seen.get(sha256);
    if (earlier !== undefined) {
      throw new PhotoEvidenceError(
        "duplicate",
        `Photo ${position} is the same file as photo ${earlier}. Remove one of them.`,
        position,
      );
    }
    seen.set(sha256, position);
    files.push(item instanceof File ? item : new File([item], `photo-${position}.${format}`));
    photos.push({ sha256, bytes: bytes.length, format });
  }
  const manifest = `${[
    PHOTO_EVIDENCE_VERSION,
    String(photos.length),
    ...photos.map((p) => `${p.sha256} ${p.bytes}`),
  ].join("\n")}\n`;
  const sha256 = await sha256Hex(new TextEncoder().encode(manifest));
  return {
    sha256,
    files,
    manifest,
    photos,
    label: `${describeCount(photos.length)} of the delivery. Photos are kept as taken, so they may include location and time data.`,
  };
}

export function renderPhotoEvidence(evidence: EvidenceRecord): EvidenceView {
  const short = evidence.sha256.slice(0, 8);
  return {
    label: `Photo evidence, fingerprint ${short}. Photos may include location and time data.`,
  };
}

/** The adapter the app registers for `kind: "photo"`. */
export const photoEvidence: EvidenceAdapter = {
  kind: PHOTO_EVIDENCE_KIND,
  prepare: preparePhotos,
  render: renderPhotoEvidence,
};
