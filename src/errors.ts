import { TaggedError } from "better-result";

/** The deck or card does not exist or has been deleted. */
export class NotFound extends TaggedError("NotFound")<{ message: string }> {}

/** An argument breaks a rule in `docs/contracts/core-api.md`. */
export class Invalid extends TaggedError("Invalid")<{ message: string }> {}

/** The collection's schema version is newer than this code supports. */
export class UnsupportedVersion extends TaggedError("UnsupportedVersion")<{
  found: number;
  supported: number;
}> {}

/** SQLite or the file system failed. `cause` is the underlying error. */
export class StorageError extends TaggedError("StorageError")<{
  message: string;
  cause: unknown;
}> {}

export type CoreError = NotFound | Invalid | UnsupportedVersion | StorageError;

/**
 * Thrown (never returned) by methods whose implementation has not landed yet.
 *
 * Calling one is a gap in the code, not an expected failure, so it is not part of any method's
 * error union. It disappears once every method is implemented.
 */
export class NotImplementedError extends Error {
  override readonly name = "NotImplementedError";

  constructor(method: string) {
    super(`${method} is not implemented yet`);
  }
}
