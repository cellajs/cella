// review:unreviewed

import { z } from '@hono/zod-openapi';
import { appConfig, type ProductEntityType } from 'shared';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { requireNoAncestorColumns } from '#/core/openapi-validation';
import { evolutionContract } from '#/core/schema-evolution/evolution-contract';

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
    expect(() => evolutionContract.product(entityType, { createItem: createItem.extend(field), fieldOps: {} })).toThrow(column);
    expect(() => evolutionContract.product(entityType, { createItem, fieldOps: field })).toThrow(column);
  });
});

/** An update specifying the channel above a row would move the row without the create check in the destination. */
describe('a body that specifies the id of a channel above its type', () => {
  // The deep fixture's types are typed apart from the app's config; its other suites cast them too.
  const item = 'item' as unknown as ProductEntityType;
  const createItem = z.object({ id: z.string() });

  it.each(['projectId', 'courseSectionId', 'courseId', 'organizationId'])('rejects %s in the field operations of a product', (column) => {
    expect(() => evolutionContract.product(item, { createItem, fieldOps: { [column]: z.string() } })).toThrow(column);
  });

  it('rejects one in the update body of a channel, and leaves the id of a channel that is no ancestor', () => {
    expect(() => requireNoAncestorColumns('courseSection', 'update body', ['name', 'courseId'])).toThrow('courseId');
    expect(() => requireNoAncestorColumns('course', 'update body', ['name', 'projectId'])).not.toThrow();
  });
});
