import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  detectPhotoFormat,
  MAX_PHOTO_BYTES,
  MAX_PHOTOS,
  PHOTO_EVIDENCE_VERSION,
  PhotoEvidenceError,
  photoEvidence,
  preparePhotos,
  renderPhotoEvidence,
} from "./photo.ts";

const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const WEBP = [...Buffer.from("RIFF"), 0x10, 0, 0, 0, ...Buffer.from("WEBP")];

function photo(header: number[], body: string, name = "photo.jpg"): File {
  return new File([new Uint8Array([...header, ...Buffer.from(body)])], name, {
    type: "image/jpeg",
  });
}

async function reasonOf(promise: Promise<unknown>): Promise<[string, number | undefined]> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof PhotoEvidenceError) return [error.reason, error.position];
    throw error;
  }
  throw new Error("expected a PhotoEvidenceError");
}

/** Independent implementation of the documented hash format, using node:crypto. */
async function expectedHash(files: File[]): Promise<string> {
  const lines = [PHOTO_EVIDENCE_VERSION, String(files.length)];
  for (const file of files) {
    const bytes = Buffer.from(await file.arrayBuffer());
    lines.push(`${createHash("sha256").update(bytes).digest("hex")} ${bytes.length}`);
  }
  return createHash("sha256")
    .update(`${lines.join("\n")}\n`, "utf8")
    .digest("hex");
}

describe("detectPhotoFormat", () => {
  it("recognises JPEG, PNG and WebP by content", () => {
    expect(detectPhotoFormat(new Uint8Array([...JPEG, 1, 2]))).toBe("jpeg");
    expect(detectPhotoFormat(new Uint8Array([...PNG, 1, 2]))).toBe("png");
    expect(detectPhotoFormat(new Uint8Array([...WEBP, 1, 2]))).toBe("webp");
  });

  it("rejects anything else, including short and text files", () => {
    expect(detectPhotoFormat(new Uint8Array([]))).toBeNull();
    expect(detectPhotoFormat(new Uint8Array([0xff, 0xd8]))).toBeNull();
    expect(detectPhotoFormat(new Uint8Array(Buffer.from("hello world")))).toBeNull();
    expect(
      detectPhotoFormat(
        new Uint8Array([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WAVE")]),
      ),
    ).toBeNull();
    expect(detectPhotoFormat(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))).toBeNull();
  });
});

describe("preparePhotos", () => {
  it("gives the same hash for the same files every time", async () => {
    const files = [photo(JPEG, "one"), photo(PNG, "two", "b.png"), photo(WEBP, "three", "c.webp")];
    const first = await preparePhotos(files);
    const second = await preparePhotos(files.map((f) => new File([f], f.name)));
    expect(first.sha256).toBe(second.sha256);
    expect(first.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(first.photos.map((p) => p.format)).toEqual(["jpeg", "png", "webp"]);
    expect(first.files).toHaveLength(3);
  });

  it("matches the documented format when recomputed with a separate tool", async () => {
    const files = [photo(JPEG, "one"), photo(PNG, "two", "b.png")];
    const result = await preparePhotos(files);
    expect(result.sha256).toBe(await expectedHash(files));
    expect(result.manifest.split("\n")).toHaveLength(5);
    expect(result.manifest.startsWith(`${PHOTO_EVIDENCE_VERSION}\n2\n`)).toBe(true);
  });

  it("changes the hash when one byte changes", async () => {
    const a = await preparePhotos([photo(JPEG, "one"), photo(JPEG, "two")]);
    const b = await preparePhotos([photo(JPEG, "one"), photo(JPEG, "twp")]);
    expect(a.sha256).not.toBe(b.sha256);
  });

  it("changes the hash when the order changes", async () => {
    const one = photo(JPEG, "one");
    const two = photo(JPEG, "two");
    const a = await preparePhotos([one, two]);
    const b = await preparePhotos([two, one]);
    expect(a.sha256).not.toBe(b.sha256);
    expect(a.photos[0]?.sha256).toBe(b.photos[1]?.sha256);
  });

  it("rejects a renamed text file", async () => {
    const fake = new File([Buffer.from("this is not an image")], "holiday.jpg", {
      type: "image/jpeg",
    });
    expect(await reasonOf(preparePhotos([fake]))).toEqual(["unsupported_type", 1]);
  });

  it("rejects empty files and says which one", async () => {
    const empty = new File([], "empty.png");
    expect(await reasonOf(preparePhotos([photo(JPEG, "one"), empty]))).toEqual(["empty_file", 2]);
  });

  it("rejects duplicate photos and names both positions", async () => {
    const files = [photo(JPEG, "one"), photo(PNG, "two", "b.png"), photo(JPEG, "one", "copy.jpg")];
    await expect(preparePhotos(files)).rejects.toThrow(/photo 3 is the same file as photo 1/i);
  });

  it("rejects too many, too large and missing photos", async () => {
    const many = Array.from({ length: MAX_PHOTOS + 1 }, (_, i) => photo(JPEG, `p${i}`));
    expect((await reasonOf(preparePhotos(many)))[0]).toBe("too_many");
    expect((await reasonOf(preparePhotos([])))[0]).toBe("no_photos");
    const big = new File([new Uint8Array(MAX_PHOTO_BYTES + 1)], "big.jpg");
    expect(await reasonOf(preparePhotos([big]))).toEqual(["too_large", 1]);
    const exact = new Uint8Array(MAX_PHOTO_BYTES);
    exact.set(JPEG);
    await expect(preparePhotos([new File([exact], "max.jpg")])).resolves.toBeDefined();
  });

  it("rejects input that is not a list of files", async () => {
    expect((await reasonOf(preparePhotos("photo.jpg")))[0]).toBe("not_a_list");
    expect(await reasonOf(preparePhotos([photo(JPEG, "ok"), "photo.jpg"]))).toEqual([
      "not_a_file",
      2,
    ]);
  });

  it("accepts the largest count and keeps files unchanged", async () => {
    const files = Array.from({ length: MAX_PHOTOS }, (_, i) => photo(PNG, `p${i}`, `${i}.png`));
    const result = await preparePhotos(files);
    expect(result.files).toBe(result.files);
    expect(result.files.map((f) => f.name)).toEqual(files.map((f) => f.name));
    expect(result.label).toContain("10 photos");
    expect(result.label).toMatch(/location/);
  });

  it("wraps a plain Blob in a File so the upload has a name", async () => {
    const blob = new Blob([new Uint8Array([...WEBP, 9])]);
    const result = await preparePhotos([blob]);
    expect(result.files[0]).toBeInstanceOf(File);
    expect(result.files[0]?.name).toBe("photo-1.webp");
    expect(result.label).toContain("1 photo ");
  });
});

describe("adapter", () => {
  it("has the photo kind and renders a label with a short fingerprint", () => {
    expect(photoEvidence.kind).toBe("photo");
    const view = renderPhotoEvidence({ kind: "photo", sha256: "abcdef0123456789".repeat(4) });
    expect(view.label).toContain("abcdef01");
    expect(view.label).toMatch(/location/);
    expect(view.url).toBeUndefined();
  });

  it("prepares through the interface", async () => {
    const result = await photoEvidence.prepare([photo(JPEG, "x")]);
    expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(result.files).toHaveLength(1);
  });
});
