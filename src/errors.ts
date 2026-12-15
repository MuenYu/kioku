import { TaggedError } from "better-result";

/** The deck, card or media file does not exist, or has been deleted. */
export class NotFound extends TaggedError("NotFound")<{
  message: string;
}> {}

/** The input breaks a rule of the contract (empty name, bad extension, ...). */
export class Invalid extends TaggedError("Invalid")<{
  message: string;
}> {}

/** The collection was written by a newer schema version than this code supports. */
export class UnsupportedVersion extends TaggedError("UnsupportedVersion")<{
  found: number;
  supported: number;
  message: string;
}> {
  constructor(args: { found: number; supported: number }) {
    super({
      ...args,
      message: `schema version ${args.found} is newer than the supported ${args.supported}`,
    });
  }
}

/** The database or file system failed. `cause` is the underlying exception. */
export class StorageError extends TaggedError("StorageError")<{
  message: string;
  cause: unknown;
}> {}

/** Every expected failure the API can return. */
export type CoreError = NotFound | Invalid | UnsupportedVersion | StorageError;

/**
 * Thrown by methods whose implementation has not landed yet. It is a programming error, so it is
 * thrown rather than returned and is never part of a method's error union.
 */
export class NotImplementedError extends Error {
  override readonly name = "NotImplementedError";

  constructor(method: string) {
    super(`${method} is not implemented yet`);
  }
}
