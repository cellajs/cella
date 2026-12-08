import { type AnyPgTable, PgTimestampString, PgTimestampStringBuilder } from 'drizzle-orm/pg-core';

/** Driver text of `timestamptz` or of a zone-less `timestamp`, which holds UTC: every connection runs in UTC. */
const driverTimestamp = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(?:([+-]\d{2})(?::?(\d{2}))?)?$/;

/** The app's one timestamp text, UTC to the millisecond; text that is no instant passes through: the row still maps. */
export const toIsoTimestamp = (value: string): string => {
  const match = driverTimestamp.exec(value);
  const [, date, time, fraction = '', hours, minutes = '00'] = match ?? [];
  const parsed = match ? new Date(`${date}T${time}.${fraction.padEnd(3, '0').slice(0, 3)}${hours ? `${hours}:${minutes}` : 'Z'}`) : new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
};

/** Drizzle's string mode hands the driver text through; this column maps it with `toIsoTimestamp`. */
class IsoTimestampString extends PgTimestampString {
  override mapFromDriverValue = toIsoTimestamp;
}

class IsoTimestampStringBuilder extends PgTimestampStringBuilder {
  /** @internal Drizzle calls it when a table builds its columns. */
  build(table: AnyPgTable) {
    return new IsoTimestampString(table, this.config);
  }
}

/** A moment in time: `timestamptz` in Postgres, ISO UTC text on both sides of the driver. */
export const isoTimestamp = () => new IsoTimestampStringBuilder('', true, undefined);

/** ISO UTC text over a zone-less `timestamp`, for partition keys: Postgres cannot retype a partition key. */
export const isoTimestampWithoutZone = () => new IsoTimestampStringBuilder('', false, undefined);

/** The stamps of rows without a writer (sessions, tokens, proofs); rows with a writer spread `auditColumns()`. */
export const timestampColumns = {
  createdAt: isoTimestamp().defaultNow().notNull(),
  updatedAt: isoTimestamp(),
  expiresAt: isoTimestamp().notNull(),
};
