// review:unreviewed

import { z } from '@hono/zod-openapi';
import { appConfig, type ProductEntityType } from 'shared';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { requireNoAncestorColumns } from '#/core/openapi-validation';
import { createUpdateSchema, productBodies } from '#/core/product-bodies';
import { applyArrayDelta, arrayDeltaSchema } from '#/core/stx/array-delta';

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

const stx = (fieldTimestamps: Record<string, unknown>) => ({ fieldTimestamps });

describe('createUpdateSchema timestamps', () => {
  const schema = createUpdateSchema({ title: z.string() });

  it('accepts a scalar op without a time, which counts as edited on arrival', () => {
    for (const body of [{ ops: { title: 'x' }, stx: stx({}) }, { ops: { title: 'x' } }]) expect(schema.parse(body)).toEqual(body);
  });

  it('rejects malformed and unrelated times', () => {
    for (const time of ['1735732800000:0001:aaaaa', 1.5, -1, null]) {
      expect(schema.safeParse({ ops: { title: 'x' }, stx: stx({ title: time }) }).success, String(time)).toBe(false);
    }
    expect(() => schema.parse({ ops: { title: 'x' }, stx: stx({ title: 100, other: 100 }) })).toThrow(/does not match a scalar op/);
  });

  it('accepts an AWSet delta without a time', () => {
    const deltaSchema = createUpdateSchema({ labels: arrayDeltaSchema(z.string()) });
    expect(deltaSchema.parse({ ops: { labels: { add: ['a'] } }, stx: stx({}) }).ops).toEqual({ labels: { add: ['a'], remove: [] } });
    expect(() => deltaSchema.parse({ ops: { labels: { add: ['a'] } }, stx: stx({ labels: 100 }) })).toThrow(/does not match a scalar op/);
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
