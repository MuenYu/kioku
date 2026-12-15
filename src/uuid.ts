import { getRandomValues } from "node:crypto";
import type { Millis } from "./model.ts";

/**
 * A UUIDv7 (RFC 9562) whose 48-bit timestamp is `now`.
 *
 * Node's built-in v7 generator is not used because it reads the system clock, and the core never reads
 * the clock (contract rule 1). The remaining 74 bits are random.
 */
export function uuidv7(now: Millis): string {
  let ms = Math.floor(now);
  if (!Number.isSafeInteger(ms) || ms < 0 || ms > 0xffff_ffff_ffff) {
    throw new RangeError(`UUIDv7 timestamp out of range: ${now}`);
  }
  const bytes = getRandomValues(new Uint8Array(16));
  for (let i = 5; i >= 0; i--) {
    bytes[i] = ms % 256;
    ms = Math.floor(ms / 256);
  }
  bytes[6] = 0x70 | (bytes[6]! & 0x0f); // version 7
  bytes[8] = 0x80 | (bytes[8]! & 0x3f); // RFC 9562 variant
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
