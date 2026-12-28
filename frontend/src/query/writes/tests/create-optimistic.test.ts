// review:unreviewed

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { getSchemaDefaults } from '~/query/writes/create-optimistic';

/** A zod upgrade that renames a `def` field the walker reads would default every optimistic entity to null. */
describe('getSchemaDefaults', () => {
  it('defaults every zod node the walker reads', () => {
    const defaults: Record<string, unknown> = getSchemaDefaults(
      z.object({
        name: z.string(),
        count: z.number(),
        flag: z.boolean(),
        list: z.array(z.string()),
        bag: z.record(z.string(), z.string()),
        nested: z.object({ inner: z.string() }),
        pair: z.tuple([z.string(), z.number()]),
        role: z.enum(['admin', 'member']),
        kind: z.literal('page'),
        nullFirst: z.union([z.string(), z.null()]),
        either: z.union([z.number(), z.boolean()]),
        maybe: z.string().optional(),
        empty: z.string().nullable(),
        preset: z.string().default('seed'),
        generated: z.string().default(() => 'computed'),
      }),
    );

    expect(defaults).toEqual({
      name: '',
      count: 0,
      flag: false,
      list: [],
      bag: {},
      nested: { inner: '' },
      pair: ['', 0],
      role: 'admin',
      kind: 'page',
      nullFirst: null,
      either: 0,
      maybe: '',
      empty: null,
      preset: 'seed',
      generated: 'computed',
    });
  });
});
