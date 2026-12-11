// review status:unreviewed

import { desc, sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { getOrderColumns } from './order-column';

const dialect = new PgDialect();
const columns = { name: sql.identifier('name'), createdAt: sql.identifier('created_at') };
const id = sql.identifier('id');

describe('getOrderColumns', () => {
  it('appends a same-direction tie-breaker', () => {
    const orderBy = getOrderColumns({ sort: 'createdAt', order: 'desc', columns, tieBreaker: id });

    expect(orderBy.map((expression) => dialect.sqlToQuery(expression).sql)).toEqual(['"created_at" desc', '"id" desc']);
  });

  it('uses the requested sort and direction', () => {
    const orderBy = getOrderColumns({ sort: 'name', order: 'asc', columns, tieBreaker: id });

    expect(dialect.sqlToQuery(orderBy[0]).sql).toBe('"name" asc');
  });

  it('appends fixed trailing expressions after the stable order', () => {
    const updatedAt = sql.identifier('updated_at');
    const orderBy = getOrderColumns({ sort: 'name', order: 'desc', columns, tieBreaker: id, append: [desc(updatedAt)] });

    expect(orderBy.map((expression) => dialect.sqlToQuery(expression).sql)).toEqual(['"name" desc', '"id" desc', '"updated_at" desc']);
  });
});
