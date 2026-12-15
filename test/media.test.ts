// PR2: media (contract rule 10). Tests never sleep or read the clock.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs, {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { afterEach, describe, mock, test } from "node:test";
import { Collection, Invalid, NotFound, StorageError } from "kioku-core";
import type { MediaRef } from "kioku-core";

const dirs: string[] = [];

afterEach(() => {
  mock.restoreAll();
  syncBuiltinESMExports();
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

/** The real `node:fs` functions, for use inside mocks. */
const real = {
  openSync: fs.openSync,
  writeSync: fs.writeSync,
  fsyncSync: fs.fsyncSync,
  renameSync: fs.renameSync,
};

/**
 * Replaces `fs[name]` for the code under test. The implementation imports named `node:fs` exports,
 * which only see the replacement after `syncBuiltinESMExports`. `afterEach` restores them.
 */
function mockFs<K extends keyof typeof real>(name: K, impl: (typeof real)[K]): void {
  mock.method(fs, name, impl);
  syncBuiltinESMExports();
}

/**
 * Compares file contents with the expected bytes by length and `Buffer.equals`. `deepEqual` on large
 * byte arrays builds a diff that can exhaust memory when the assertion fails.
 */
function assertSameBytes(actual: Buffer, expected: Uint8Array, label = "bytes"): void {
  assert.equal(actual.length, expected.length, `${label}: length`);
  assert.ok(actual.equals(expected), `${label}: content differs`);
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
      assertSameBytes(readFileSync(path), bytes);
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
    assertSameBytes(readFileSync(ok(collection.mediaPath(first))), PNG);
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
    assertSameBytes(readFileSync(ok(after.mediaPath(ref))), PNG);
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
    assertSameBytes(readFileSync(path), PNG);
    assert.equal(readFileSync(outside, "utf8"), "outside");
    ok(collection.close());
  });
});

describe("atomic media writes (rule 10)", () => {
  test("the target only appears by renaming a complete temporary file from the same directory", () => {
    const dir = tempDir();
    const mediaDir = join(dir, "media");
    const collection = open(dir);
    const bytes = new Uint8Array(256 * 1024).map((_, i) => (i * 7) % 256);
    const target = join(mediaDir, `${sha256(bytes)}.bin`);
    const opened: string[] = [];
    const renames: Array<[string, string]> = [];
    mockFs("openSync", ((path: fs.PathLike, ...rest: [never]) => {
      opened.push(String(path));
      return real.openSync(path, ...rest);
    }) as typeof real.openSync);
    mockFs("renameSync", (from, to) => {
      renames.push([String(from), String(to)]);
      // At the moment of the rename the temporary file is complete and the target does not exist.
      assert.equal(to, target);
      assert.equal(dirname(String(from)), mediaDir);
      assert.ok(basename(String(from)).startsWith("."), "temporary file names start with a dot");
      assertSameBytes(readFileSync(from), bytes, "temporary file at rename");
      assert.ok(!existsSync(target), "target exists before the rename");
      real.renameSync(from, to);
    });

    ok(collection.addMedia(bytes, "bin"));
    assert.equal(renames.length, 1);
    assert.ok(!opened.includes(target), "the target is never opened for writing");
    assert.deepEqual(readdirSync(mediaDir), [basename(target)]);
    assertSameBytes(readFileSync(target), bytes);
    ok(collection.close());
  });

  for (const failing of ["writeSync", "fsyncSync", "renameSync"] as const) {
    test(`a write that fails in ${failing} never creates the target and removes its temporary file`, () => {
      const dir = tempDir();
      const mediaDir = join(dir, "media");
      const collection = open(dir);
      const bytes = new Uint8Array(1000).fill(42);
      let renamed = false;
      const fail = (): never => {
        throw Object.assign(new Error(`${failing} failed`), { code: "EIO" });
      };
      if (failing === "writeSync") {
        // Write half of the bytes, then fail.
        let calls = 0;
        mockFs("writeSync", ((fd: number, buffer: Uint8Array, offset: number) => {
          calls += 1;
          if (calls > 1) fail();
          return real.writeSync(fd, buffer, offset, buffer.length / 2);
        }) as typeof real.writeSync);
      } else if (failing === "fsyncSync") {
        mockFs("fsyncSync", fail);
      } else {
        mockFs("renameSync", fail);
      }
      if (failing !== "renameSync") {
        mockFs("renameSync", (from, to) => {
          renamed = true;
          real.renameSync(from, to);
        });
      }

      const result = collection.addMedia(bytes, "bin");
      assertErr(result, StorageError, failing);
      assert.ok(!renamed, "nothing was renamed into place");
      assert.deepEqual(readdirSync(mediaDir), [], "no target and no temporary file");
      mock.restoreAll();
      syncBuiltinESMExports();
      assertErr(collection.mediaPath({ fileName: `${sha256(bytes)}.bin` }), NotFound, failing);
      ok(collection.close());
    });
  }

  test("an existing file at the temporary name is someone else's and is not removed", () => {
    const dir = tempDir();
    const mediaDir = join(dir, "media");
    const collection = open(dir);
    let squatted: string | undefined;
    mockFs("openSync", ((path: fs.PathLike, flags: fs.OpenMode, ...rest: [never]) => {
      if (flags === "wx") {
        squatted = String(path);
        writeFileSync(squatted, "someone else's file");
      }
      return real.openSync(path, flags, ...rest);
    }) as typeof real.openSync);

    assertErr(collection.addMedia(PNG, "png"), StorageError);
    assert.ok(squatted !== undefined);
    assert.equal(readFileSync(squatted, "utf8"), "someone else's file");
    assert.deepEqual(readdirSync(mediaDir), [basename(squatted)]);
    ok(collection.close());
  });
});

describe("the media directory itself (rule 10)", () => {
  const replacements: Array<[string, (mediaDir: string, outside: string) => void]> = [
    ["a symlink to a directory outside the collection", (mediaDir, outside) => symlinkSync(outside, mediaDir)],
    ["a regular file", (mediaDir) => writeFileSync(mediaDir, "")],
    ["missing", () => {}],
  ];
  for (const [label, replace] of replacements) {
    test(`when dir/media is ${label}, addMedia and mediaPath are StorageError and touch nothing outside`, () => {
      const dir = tempDir();
      const outside = join(tempDir(), "outside");
      mkdirSync(outside);
      const fileName = `${sha256(PNG)}.png`;
      writeFileSync(join(outside, fileName), "outside");
      const collection = open(dir);
      const mediaDir = join(dir, "media");
      rmSync(mediaDir, { recursive: true });
      replace(mediaDir, outside);

      assertErr(collection.addMedia(PNG, "png"), StorageError, "addMedia");
      assertErr(collection.addMedia(new Uint8Array([1]), "png"), StorageError, "addMedia new bytes");
      assertErr(collection.mediaPath({ fileName }), StorageError, "mediaPath");
      assert.deepEqual(readdirSync(outside), [fileName]);
      assert.equal(readFileSync(join(outside, fileName), "utf8"), "outside");
      // Input is still checked first.
      assertErr(collection.addMedia(PNG, ""), Invalid, "invalid ext");
      assertErr(collection.mediaPath({ fileName: "../x" }), Invalid, "invalid name");
      ok(collection.close());
    });
  }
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
