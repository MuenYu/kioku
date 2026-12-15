// PR2: media (contract rule 10). Tests never sleep or read the clock.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative } from "node:path";
import { afterEach, describe, test } from "node:test";
import { Collection, Invalid, NotFound, StorageError } from "kioku-core";
import type { MediaRef } from "kioku-core";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kioku-media-"));
  dirs.push(dir);
  return dir;
}

function open(dir: string): Collection {
  const result = Collection.open(dir);
  if (result.isErr()) assert.fail(`open failed: ${result.error.message}`);
  return result.value;
}

function ok<T>(result: { isOk(): boolean; value?: T; error?: { message: string } }): T {
  if (!result.isOk()) assert.fail(`expected Ok, got ${result.error?.message}`);
  return result.value as T;
}

function assertErr(
  result: { isErr(): boolean; error?: unknown },
  kind: typeof NotFound | typeof Invalid | typeof StorageError,
  label?: string,
): void {
  assert.ok(result.isErr(), `${label ?? ""}: expected Err`);
  assert.ok(kind.is(result.error), `${label ?? ""}: expected ${kind.name}, got ${String(result.error)}`);
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]);
const HASH = "ab".repeat(32);

describe("addMedia (rule 10)", () => {
  test("stores the bytes as media/<sha256>.<lowercased ext> and mediaPath returns its absolute path", () => {
    const dir = tempDir();
    const collection = open(dir);
    const big = new Uint8Array(3 * 1024 * 1024).map((_, i) => (i * 31) % 251);
    const cases: Array<[Uint8Array, string, string]> = [
      [PNG, "PNG", "png"],
      [new Uint8Array([1, 2, 3]), "Mp3", "mp3"],
      [new Uint8Array(0), "bin", "bin"],
      [big, "WEBM2", "webm2"],
      [new Uint8Array([4]), "abcdefghi0", "abcdefghi0"],
    ];
    for (const [bytes, ext, lower] of cases) {
      const ref = ok(collection.addMedia(bytes, ext));
      assert.equal(ref.fileName, `${sha256(bytes)}.${lower}`);
      const path = ok(collection.mediaPath(ref));
      assert.ok(isAbsolute(path));
      assert.equal(path, join(dir, "media", ref.fileName));
      assert.deepEqual(new Uint8Array(readFileSync(path)), bytes);
    }
    ok(collection.close());
  });

  test("identical bytes give the same reference and writing them twice is not an error", () => {
    const dir = tempDir();
    const collection = open(dir);
    const first = ok(collection.addMedia(PNG, "png"));
    const second = ok(collection.addMedia(new Uint8Array(PNG), "PNG"));
    assert.deepEqual(second, first);
    assert.deepEqual(readdirSync(join(dir, "media")), [first.fileName]);
    assert.deepEqual(new Uint8Array(readFileSync(ok(collection.mediaPath(first)))), PNG);
    // Same bytes under another extension is another file.
    const jpg = ok(collection.addMedia(PNG, "jpg"));
    assert.notEqual(jpg.fileName, first.fileName);
    ok(collection.close());
  });

  test("media survives closing and reopening the collection", () => {
    const dir = tempDir();
    const before = open(dir);
    const ref = ok(before.addMedia(PNG, "png"));
    ok(before.close());
    const after = open(dir);
    assert.deepEqual(new Uint8Array(readFileSync(ok(after.mediaPath(ref)))), PNG);
    ok(after.close());
  });

  test("a relative collection directory still gives an absolute media path", () => {
    const dir = tempDir();
    const collection = open(relative(process.cwd(), dir));
    const path = ok(collection.mediaPath(ok(collection.addMedia(PNG, "png"))));
    assert.ok(isAbsolute(path));
    assert.equal(path, join(dir, "media", `${sha256(PNG)}.png`));
    ok(collection.close());
  });

  test("an invalid extension is Invalid and writes nothing", () => {
    const dir = tempDir();
    const collection = open(dir);
    const invalid = [
      "",
      "abcdefghijk", // 11 characters
      "tar.gz",
      ".png",
      "png.",
      "a/b",
      "/png",
      "..",
      "a\\b",
      " png",
      "png ",
      "png\n",
      "p-g",
      "p_g",
      "é",
      "pngé",
      "K", // Kelvin sign: lowercases to ASCII "k"
      "İ", // Latin capital I with dot: lowercases to "i" plus a combining dot
      "ｐｎｇ", // full-width letters
      "😀",
      "\0",
    ];
    for (const ext of invalid) assertErr(collection.addMedia(PNG, ext), Invalid, JSON.stringify(ext));
    assert.deepEqual(readdirSync(join(dir, "media")), []);
    ok(collection.close());
  });

  test("the write is atomic: the target only appears complete, and a failed write leaves no file behind", () => {
    const dir = tempDir();
    const mediaDir = join(dir, "media");
    const collection = open(dir);

    // A successful write leaves exactly the target file: no temporary file is left over.
    const ref = ok(collection.addMedia(PNG, "png"));
    assert.deepEqual(readdirSync(mediaDir), [ref.fileName]);

    // Make the final rename fail: a directory already occupies the target name. The write must fail
    // as StorageError, remove its temporary file and not create or change anything at the target.
    const bytes = new Uint8Array([7, 7, 7]);
    const blocked = `${sha256(bytes)}.png`;
    mkdirSync(join(mediaDir, blocked, "inside"), { recursive: true });
    assertErr(collection.addMedia(bytes, "png"), StorageError, "blocked rename");
    assert.deepEqual(readdirSync(mediaDir).sort(), [ref.fileName, blocked].sort());
    assert.ok(statSync(join(mediaDir, blocked)).isDirectory());
    assert.deepEqual(readdirSync(join(mediaDir, blocked)), ["inside"]);
    // A directory is not a stored media file.
    assertErr(collection.mediaPath({ fileName: blocked }), NotFound, "directory at target");
    ok(collection.close());
  });

  test("a symlink at the target name is replaced by the real file", () => {
    const dir = tempDir();
    const outside = join(tempDir(), "outside.png");
    writeFileSync(outside, "outside");
    const collection = open(dir);
    const fileName = `${sha256(PNG)}.png`;
    symlinkSync(outside, join(dir, "media", fileName));

    assert.equal(ok(collection.addMedia(PNG, "png")).fileName, fileName);
    const path = ok(collection.mediaPath({ fileName }));
    assert.ok(lstatSync(path).isFile());
    assert.deepEqual(new Uint8Array(readFileSync(path)), PNG);
    assert.equal(readFileSync(outside, "utf8"), "outside");
    ok(collection.close());
  });
});

describe("mediaPath (rule 10)", () => {
  test("names that are not <64 lowercase hex>.<ext> are Invalid", () => {
    const dir = tempDir();
    const collection = open(dir);
    const stored = ok(collection.addMedia(PNG, "png")).fileName;
    const invalid = [
      "",
      "../collection.sqlite",
      `../${stored}`,
      `../media/${stored}`,
      `./${stored}`,
      `media/${stored}`,
      `${HASH.slice(0, 32)}/${HASH.slice(32)}.png`,
      `${HASH.slice(0, 32)}\\${HASH.slice(32)}.png`,
      join(dir, "media", stored), // absolute path
      `/${stored}`,
      "..",
      ".",
      stored.toUpperCase(),
      `${HASH.toUpperCase()}.png`,
      `${HASH}.PNG`,
      `${HASH.slice(1)}.png`, // 63 hex
      `${HASH}a.png`, // 65 hex
      HASH, // no ext
      `${HASH}.`,
      `.${HASH}.png`,
      `${HASH}.png.tmp`,
      `${HASH}.abcdefghijk`, // ext too long
      `${HASH}.p-g`,
      `${HASH}.png\n`,
      `${HASH}.png\0`,
      `${"g".repeat(64)}.png`, // not hex
      `.${stored}.0123456789abcdef.tmp`, // the temporary file pattern
    ];
    for (const fileName of invalid) {
      assertErr(collection.mediaPath({ fileName }), Invalid, JSON.stringify(fileName));
    }
    ok(collection.close());
  });

  test("a valid name with no file is NotFound", () => {
    const collection = open(tempDir());
    assertErr(collection.mediaPath({ fileName: `${HASH}.png` }), NotFound);
    // Same hash as a stored file, other extension.
    const stored = ok(collection.addMedia(PNG, "png")).fileName;
    assertErr(collection.mediaPath({ fileName: stored.replace(/\.png$/, ".jpg") }), NotFound);
    ok(collection.close());
  });

  test("a symlink in the media directory is not a stored file, so the path never leaves the directory", () => {
    const dir = tempDir();
    const outside = join(tempDir(), "secret.txt");
    writeFileSync(outside, "secret");
    const collection = open(dir);
    const fileName = `${HASH}.txt`;
    symlinkSync(outside, join(dir, "media", fileName));
    assertErr(collection.mediaPath({ fileName }), NotFound);
    ok(collection.close());
  });

  test("every Ok path is inside the media directory", () => {
    const dir = tempDir();
    const collection = open(dir);
    const refs: MediaRef[] = [0, 1, 2].map((n) => ok(collection.addMedia(new Uint8Array([n]), "bin")));
    for (const ref of refs) {
      assert.equal(dirname(ok(collection.mediaPath(ref))), join(dir, "media"));
    }
    ok(collection.close());
  });
});

describe("media after close", () => {
  test("addMedia and mediaPath throw after close, before validating input", () => {
    const dir = tempDir();
    const collection = open(dir);
    const ref = ok(collection.addMedia(PNG, "png"));
    ok(collection.close());
    const calls: Array<[string, () => unknown]> = [
      ["addMedia", () => collection.addMedia(PNG, "png")],
      ["addMedia invalid ext", () => collection.addMedia(PNG, "")],
      ["mediaPath", () => collection.mediaPath(ref)],
      ["mediaPath invalid", () => collection.mediaPath({ fileName: "../x" })],
      ["mediaPath missing", () => collection.mediaPath({ fileName: `${HASH}.png` })],
    ];
    for (const [name, call] of calls) assert.throws(call, /closed/, name);
    assert.deepEqual(readdirSync(join(dir, "media")), [ref.fileName]);
  });
});
