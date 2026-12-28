// review:unreviewed

import { sql } from 'drizzle-orm';
import { index, text, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { generateId } from 'shared/utils/entity-id';
import { writerColumn } from '#/db/utils/audit-columns';
import { maxLength } from '#/db/utils/constraints';
import { defineTable } from '#/db/utils/define-table';
import { isoTimestamp, timestampColumns } from '#/db/utils/timestamp-columns';

export const submissionKinds = ['waitlist', 'info', 'contact'] as const;

/** Waitlist signups, info requests and contact form messages. */
export const submissionsTable = defineTable(
  'submissions',
  {
    createdAt: timestampColumns.createdAt,
    id: uuid().primaryKey().$defaultFn(generateId),
    message: text(),
    email: varchar({ length: maxLength.field }).notNull(),
    kind: varchar({ enum: submissionKinds }).notNull(),
    /** When the first approval or invitation email went to a waitlist submission's address; responses carry it as `invited`. */
    emailedAt: isoTimestamp(),
    /** A system admin's approval of a waitlist submission: its address may sign up and create its own organization. */
    approvedAt: isoTimestamp(),
    approvedBy: writerColumn(),
  },
  (table) => [
    index('submissions_emails').on(table.email),
    index('submissions_created_at').on(table.createdAt),
    uniqueIndex('submissions_unique_signup_email_kind').on(sql`lower(${table.email})`, table.kind).where(sql`${table.kind} in ('waitlist', 'info')`),
  ],
);

export type SubmissionModel = typeof submissionsTable.$inferSelect;
export type InsertSubmissionModel = typeof submissionsTable.$inferInsert;
