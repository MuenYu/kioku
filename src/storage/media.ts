// Media files (contract rule 10): `media/<sha256 hex>.<ext>`, written atomically.
import { createHash, randomBytes } from "node:crypto";
import { closeSync, fsyncSync, lstatSync, openSync, renameSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import { Result } from "better-result";
import { Invalid, NotFound, StorageError } from "../errors.ts";
import type { MediaRef } from "../model.ts";

/**
 * Checked before lowercasing: `toLowerCase` maps some non-ASCII letters to ASCII (the Kelvin sign
 * U+212A becomes `k`), so lowercasing first would let them through.
 */
const EXT_INPUT = /^[A-Za-z0-9]{1,10}$/;

/** A stored media file name. Temporary files start with `.`, so they never match. */
const MEDIA_FILE_NAME = /^[0-9a-f]{64}\.[a-z0-9]{1,10}$/;

function storageError(action: string, cause: unknown): StorageError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new StorageError({ message: `${action}: ${detail}`, cause });
}

function errorCode(cause: unknown): unknown {
  return typeof cause === "object" && cause !== null && "code" in cause ? cause.code : undefined;
}

/** `true` when `path` is a regular file; symlinks and directories are not followed or counted. */
function isRegularFile(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch (cause) {
    if (errorCode(cause) === "ENOENT") return false;
    throw cause;
  }
}

/**
 * Throws unless `mediaDir` is a real directory. A symlink (or anything else) at `dir/media` could
 * point outside the collection, so it is not used. This is checked on every call, not held: a
 * directory swapped between the check and the use is not detected.
 */
function assertMediaDir(mediaDir: string): void {
  if (!lstatSync(mediaDir).isDirectory()) throw new Error(`${mediaDir} is not a directory`);
}

/**
 * Writes `bytes` to the new file `temp`, flushed to disk, then renames it to `target`. On failure the
 * temporary file is removed, but only when this call created it: `wx` fails on an existing file,
 * which belongs to someone else.
 */
function writeAtomically(temp: string, target: string, bytes: Uint8Array): void {
  const fd = openSync(temp, "wx");
  try {
    try {
      let written = 0;
      while (written < bytes.length) written += writeSync(fd, bytes, written, bytes.length - written);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, target);
  } catch (cause) {
    try {
      rmSync(temp, { force: true });
    } catch {
      // Report the write failure, not the cleanup failure.
    }
    throw cause;
  }
}

/**
 * Stores `bytes` as `<sha256>.<ext>` in `mediaDir` and returns its reference.
 *
 * The target name only ever appears through `rename` of a complete, fsynced temporary file in the
 * same directory, so a reader never sees a partially written media file. A failed write removes its
 * temporary file. When the target already exists the bytes are not written again.
 */
export function addMedia(mediaDir: string, bytes: Uint8Array, ext: string): Result<MediaRef, Invalid | StorageError> {
  if (!EXT_INPUT.test(ext)) {
    return Result.err(new Invalid({ message: `media extension ${JSON.stringify(ext)} must match [a-z0-9]{1,10}` }));
  }
  const fileName = `${createHash("sha256").update(bytes).digest("hex")}.${ext.toLowerCase()}`;
  const target = join(mediaDir, fileName);
  try {
    assertMediaDir(mediaDir);
    if (isRegularFile(target)) return Result.ok({ fileName });
    writeAtomically(join(mediaDir, `.${fileName}.${randomBytes(8).toString("hex")}.tmp`), target, bytes);
    return Result.ok({ fileName });
  } catch (cause) {
    return Result.err(storageError(`cannot store media ${fileName}`, cause));
  }
}

/**
 * The absolute path of a stored media file. Only `<64 lowercase hex>.<ext>` is accepted, so the
 * name has no separator or `..` and the path stays inside `mediaDir`. A symlink is not a stored
 * file and gives `NotFound`, and `mediaDir` itself must be a real directory (else `StorageError`), so
 * the result never points outside the directory either.
 */
export function mediaPath(mediaDir: string, ref: MediaRef): Result<string, Invalid | NotFound | StorageError> {
  const { fileName } = ref;
  if (typeof fileName !== "string" || !MEDIA_FILE_NAME.test(fileName)) {
    return Result.err(new Invalid({ message: `${JSON.stringify(fileName)} is not a media file name` }));
  }
  const path = join(mediaDir, fileName);
  try {
    assertMediaDir(mediaDir);
    return isRegularFile(path) ? Result.ok(path) : Result.err(new NotFound({ message: `media ${fileName} not found` }));
  } catch (cause) {
    return Result.err(storageError(`cannot read media ${fileName}`, cause));
  }
}
