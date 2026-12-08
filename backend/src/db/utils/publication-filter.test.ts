import type { SQL } from 'drizzle-orm';
import { PgDialect, pgTable, timestamp, varchar } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { publicationRowFilter, publishedRowFilter } from './publication-filter';
import { publishedRowsPredicate } from './published-predicate';

const draftProduct = pgTable('test_pub_items', { id: varchar('id').primaryKey(), publishedAt: timestamp('published_at', { mode: 'string' }) });

const plainProduct = pgTable('test_pub_attachments', { id: varchar('id').primaryKey() });

const normalize = (s: string) => s.replaceAll('"', '').replace(/[()]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const compile = (predicate: SQL | undefined) => new PgDialect().sqlToQuery(predicate as SQL);

// Channel-entity shape: has publishedAt (the invitation gate) but is NOT a product.
const channel = pgTable('test_pub_courses', {
  id: varchar('id').primaryKey(),
  publishedAt: timestamp('published_at', { mode: 'string' }).defaultNow(),
});

describe('publicationRowFilter', () => {
  const productTypes = ['item', 'attachment'] as const;

  it('filters draft-lifecycle product tables only', () => {
    expect(publicationRowFilter('item', draftProduct, productTypes)).toBe(publishedRowFilter);
    expect(publicationRowFilter('attachment', plainProduct, productTypes)).toBeUndefined();
  });

  it('never filters channel tables, even with a publishedAt column', () => {
    expect(publicationRowFilter('course', channel, productTypes)).toBeUndefined();
  });

  it('the publication filter and the API read predicate express the SAME condition', () => {
    // The replication boundary and the read boundary must not drift: compare the compiled predicate with the constant.
    const predicate = publishedRowsPredicate(draftProduct);
    expect(predicate).toBeDefined();
    expect(normalize(compile(predicate).sql)).toBe(normalize(`test_pub_items.${publishedRowFilter}`));
  });
});
