// review:unreviewed

import { z } from '@hono/zod-openapi';
import { appConfig, type ProductEntityType } from 'shared';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { requireNoAncestorColumns } from '#/core/openapi-validation';
import { createUpdateSchema, productBodies } from '#/core/product-bodies';
import { applyArrayDelta, arrayDeltaSchema } from '#/core/stx/array-delta';
import { _resetHLC, compareHLC, maxClockSkewMs } from '#/core/stx/hlc';
import { resolveServerFieldOps } from '#/core/stx/resolve-update';

// The app's tables load with the app's hierarchy. The cases read a deep fixture type from the fixture, three channels
// deep, also where the app has a type of that name (such as `project` or `task`).
const routing = vi.hoisted(() => ({ fixtureFirst: false }));
vi.mock('shared', async (importOriginal) => {
  const shared = await importOriginal<typeof import('shared')>();
  const { deepHierarchy } = await import('shared/testing/deep-fixture');
  const app = shared.hierarchy;
  const fixtureType = (type: string) => deepHierarchy.allTypes.some((known) => known === type);
  const appType = (type: string) => app.allTypes.some((known) => known === type);
  const owner = (type: string) => (fixtureType(type) && (routing.fixtureFirst || !appType(type)) ? deepHierarchy : app);
  const getOrderedAncestors = (type: string) => owner(type).getOrderedAncestors(type);
  const isChannel = (type: string) => owner(type).isChannel(type);
  const isProduct = (type: string) => owner(type).isProduct(type);
  const routed = { getOrderedAncestors: { value: getOrderedAncestors }, isChannel: { value: isChannel }, isProduct: { value: isProduct } };
  return { ...shared, isChannel, isProduct, hierarchy: Object.create(app, routed) };
});

beforeAll(() => {
  routing.fixtureFirst = true;
});

/** A body that sets a share column would open a row past the checks of `~share`. */
describe('a product body that specifies a share column', () => {
  const [entityType] = appConfig.productEntityTypes;
  const createItem = z.object({ id: z.string(), name: z.string() });

  it.each(['shared', 'sharedBy', 'shareEndsAt'])('rejects %s in a create item or in field operations', (column) => {
    const field = { [column]: z.string() };
    expect(() => productBodies(entityType, { createItem: createItem.extend(field), fieldOps: {} })).toThrow(column);
    expect(() => productBodies(entityType, { createItem, fieldOps: field })).toThrow(column);
  });
});

/** An update specifying the channel above a row would move the row without the create check in the destination. */
describe('a body that specifies the id of a channel above its type', () => {
  // The deep fixture's types are typed apart from the app's config; its other suites cast them too.
  const item = 'item' as unknown as ProductEntityType;
  const createItem = z.object({ id: z.string() });

  it.each(['projectId', 'courseSectionId', 'courseId', 'organizationId'])('rejects %s in the field operations of a product', (column) => {
    expect(() => productBodies(item, { createItem, fieldOps: { [column]: z.string() } })).toThrow(column);
  });

  it('rejects one in the update body of a channel, and leaves the id of a channel that is no ancestor', () => {
    expect(() => requireNoAncestorColumns('courseSection', 'update body', ['name', 'courseId'])).toThrow('courseId');
    expect(() => requireNoAncestorColumns('course', 'update body', ['name', 'projectId'])).not.toThrow();
  });
});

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
