// review:unreviewed

import { z } from '@hono/zod-openapi';
import { afterEach, describe, expect, it } from 'vitest';
import { createUpdateSchema } from '#/core/schema-evolution/update-schema';
import { applyArrayDelta, arrayDeltaSchema } from '#/core/stx/array-delta';
import { _resetHLC, compareHLC, maxClockSkewMs } from '#/core/stx/hlc';
import { resolveServerFieldOps } from '#/core/stx/resolve-update';

const stx = (fieldTimestamps: Record<string, string>) => ({ mutationId: 'm1', sourceId: 's1', fieldTimestamps });
const hlc = '100:0001:aaaaa';

afterEach(() => _resetHLC());

describe('createUpdateSchema timestamps', () => {
  const schema = createUpdateSchema({ title: z.string() });

  it('accepts a scalar op without an HLC, which counts as edited on arrival', () => {
    expect(schema.parse({ ops: { title: 'x' }, stx: stx({}) }).ops).toEqual({ title: 'x' });
  });

  it('rejects malformed and unrelated HLC entries', () => {
    expect(() => schema.parse({ ops: { title: 'x' }, stx: stx({ title: 'invalid' }) })).toThrow(/Invalid HLC/);
    expect(() => schema.parse({ ops: { title: 'x' }, stx: stx({ title: hlc, other: hlc }) })).toThrow(/does not match a scalar op/);
  });

  it('accepts an AWSet delta without an HLC', () => {
    const deltaSchema = createUpdateSchema({ labels: arrayDeltaSchema(z.string()) });
    expect(deltaSchema.parse({ ops: { labels: { add: ['a'] } }, stx: stx({}) }).ops).toEqual({ labels: { add: ['a'], remove: [] } });
    expect(() => deltaSchema.parse({ ops: { labels: { add: ['a'] } }, stx: stx({ labels: hlc }) })).toThrow(/does not match a scalar op/);
  });
});

describe('arrayDeltaSchema', () => {
  const deltaSchema = arrayDeltaSchema(z.uuid(), 2);

  it('validates item shape and applies defaults', () => {
    expect(deltaSchema.parse({ add: ['00000000-0000-4000-8000-000000000001'] })).toEqual({
      add: ['00000000-0000-4000-8000-000000000001'],
      remove: [],
    });
  });

  it.each([
    { add: ['not-an-id'] },
    { add: ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001'] },
    { add: ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003'] },
    { add: ['00000000-0000-4000-8000-000000000001'], remove: ['00000000-0000-4000-8000-000000000001'] },
  ])('rejects an invalid delta %j', (input) => {
    expect(deltaSchema.safeParse(input).success).toBe(false);
  });

  it('keeps direct application idempotent when an unchecked caller supplies duplicates', () => {
    expect(applyArrayDelta([], { add: ['a', 'a'], remove: [] })).toEqual(['a']);
  });
});

describe('resolveServerFieldOps', () => {
  it('gives a server write an HLC timestamp newer than the stored one', () => {
    // Ahead of the wall clock but inside the skew bound: the server's HLC timestamp must still come after this stored one.
    const storedHLC = `${Date.now() + maxClockSkewMs / 2}:0007:aaaaa`;
    const entity = { id: 'a1', title: 'old', stx: { mutationId: 'm0', sourceId: 's0', fieldTimestamps: { title: storedHLC } } };

    const resolved = resolveServerFieldOps(entity, { title: 'new' });
    expect(resolved.changed).toBe(true);
    if (!resolved.changed) return;
    expect(resolved.values).toEqual({ title: 'new' });
    expect(resolved.stx.sourceId).toBe('server');
    expect(compareHLC(resolved.stx.fieldTimestamps.title, storedHLC)).toBe(1);
  });
});
