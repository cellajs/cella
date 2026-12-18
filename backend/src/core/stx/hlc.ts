// review:unreviewed

import { formatHlc } from 'shared/sync/hlc';

/** The digit bounds cap the `BigInt` cost of a request's HLC timestamp and the length of every later server HLC timestamp. */
const hlcPattern = /^(\d{1,16}):(\d{4,10}):([0-9a-z]{5})$/;

/** The longest string hlcPattern takes. */
export const hlcMaxLength = 33;

/** The largest counter hlcPattern takes: a server HLC timestamp at it moves to the next millisecond. */
const maxCounter = 9_999_999_999n;

/** How far an HLC timestamp may run ahead of the wall clock and still count: one request cannot order every later write. */
export const maxClockSkewMs = 60_000;

interface ParsedHLC {
  timestamp: bigint;
  counter: bigint;
  source: string;
}

let lastTimestamp = 0n;
let lastCounter = 0n;

/** Parse `millis:counter:sourceHash`, returning `null` for malformed input. */
export function parseHLC(value: string): ParsedHLC | null {
  const match = hlcPattern.exec(value);
  return match ? { timestamp: BigInt(match[1]), counter: BigInt(match[2]), source: match[3] } : null;
}

/** Whether `value` is an HLC in the `millis:counter:sourceHash` form. */
export const isValidHLC = (value: string): boolean => parseHLC(value) !== null;

/** Whether `value` is an HLC whose millis lie more than `ms` ahead of the wall clock. */
export function isAheadOfClock(value: string, ms: number): boolean {
  const parsed = parseHLC(value);
  return parsed !== null && parsed.timestamp > BigInt(Date.now() + ms);
}

function requireHLC(value: string): ParsedHLC {
  const parsed = parseHLC(value);
  if (!parsed) throw new TypeError(`Invalid HLC timestamp: "${value}"`);
  return parsed;
}

/** Advances beyond the last generated timestamp. */
function createHLC(now: number, sourceId: string): string {
  if (!Number.isSafeInteger(now) || now < 0) throw new RangeError(`Invalid HLC time: ${now}`);
  const timestamp = BigInt(now);
  if (timestamp > lastTimestamp) {
    lastTimestamp = timestamp;
    lastCounter = 0n;
  } else if (lastCounter >= maxCounter) {
    lastTimestamp++;
    lastCounter = 0n;
  } else {
    lastCounter++;
  }
  return formatHlc(lastTimestamp, lastCounter, sourceId);
}

/** Compares by millis, counter, then source hash. Throws when either timestamp is malformed. */
export function compareHLC(a: string, b: string): -1 | 0 | 1 {
  const left = requireHLC(a);
  const right = requireHLC(b);
  if (left.timestamp !== right.timestamp) return left.timestamp < right.timestamp ? -1 : 1;
  if (left.counter !== right.counter) return left.counter < right.counter ? -1 : 1;
  if (left.source < right.source) return -1;
  if (left.source > right.source) return 1;
  return 0;
}

/** Keeps server-initiated timestamps causally later than the client writes that trigger them. */
export function advanceClock(receivedHLC: string): void {
  const parsed = parseHLC(receivedHLC);
  if (!parsed || isAheadOfClock(receivedHLC, maxClockSkewMs)) return;
  const { timestamp, counter } = parsed;
  if (timestamp > lastTimestamp) {
    lastTimestamp = timestamp;
    lastCounter = counter;
  } else if (timestamp === lastTimestamp && counter > lastCounter) {
    lastCounter = counter;
  }
}

/** Generates a server HLC timestamp under `sourceId`. */
export const generateServerHLC = (sourceId: string): string => createHLC(Date.now(), sourceId);

/** The HLC timestamp of an edit made at `millis` that holds the value stored under `storedHLC`, which it therefore always follows. */
export function hlcAfter(storedHLC: string | undefined, millis: number, sourceId: string): string {
  const stored = storedHLC ? parseHLC(storedHLC) : null;
  if (!stored || BigInt(millis) > stored.timestamp) return formatHlc(millis, 0, sourceId);
  if (stored.counter >= maxCounter) return formatHlc(stored.timestamp + 1n, 0, sourceId);
  return formatHlc(stored.timestamp, stored.counter + 1n, sourceId);
}

/** Reset HLC state (for testing only). */
export function _resetHLC(): void {
  lastTimestamp = 0n;
  lastCounter = 0n;
}
