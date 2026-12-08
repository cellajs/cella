import { z } from '@hono/zod-openapi';
import { appConfig, type ChannelEntityType, type ProductEntityType } from 'shared';
import { describe, expect, it, vi } from 'vitest';
import { evolutionContract } from '#/core/schema-evolution/evolution-contract';

// The deep fixture's types take their ancestors from its channels three levels deep; the app's tables load as they are.
vi.mock('shared', async (importOriginal) => {
  const shared = await importOriginal<typeof import('shared')>();
  const { deepHierarchy } = await import('shared/testing/deep-fixture');
  const app = shared.hierarchy;
  const getOrderedAncestors = (type: string) => (app.allTypes.some((known) => known === type) ? app : deepHierarchy).getOrderedAncestors(type);
  return { ...shared, hierarchy: Object.create(app, { getOrderedAncestors: { value: getOrderedAncestors } }) };
});

/** A body that could set a share would open a row past the checks of `~share`. A module that declares one does not load. */
describe('a product body that names a share column', () => {
  const [entityType] = appConfig.productEntityTypes;
  const createItem = z.object({ id: z.string(), name: z.string() });

  it.each(['shareCode', 'shared', 'sharedBy', 'shareEndsAt'])('refuses %s in a create item or in update ops', (column) => {
    const field = { [column]: z.string() };
    expect(() => evolutionContract.product(entityType, { createItem: createItem.extend(field), updateOps: {} })).toThrow(column);
    expect(() => evolutionContract.product(entityType, { createItem, updateOps: field })).toThrow(column);
  });
});

/** A move is decided as a create in the destination: an update that names the channel above a row would skip that. */
describe('a body that names the id of a channel above its type', () => {
  // The deep fixture's types are typed apart from the app's config, as its other suites cast them.
  const item = 'item' as unknown as ProductEntityType;
  const channel = (type: string) => type as unknown as ChannelEntityType;
  const createItem = z.object({ id: z.string() });

  it.each(['projectId', 'courseSectionId', 'courseId', 'organizationId'])('refuses %s in the update ops of a product', (column) => {
    expect(() => evolutionContract.product(item, { createItem, updateOps: { [column]: z.string() } })).toThrow(column);
  });

  it('refuses one in the update body of a channel, and leaves the id of a channel that is no ancestor', () => {
    const updateBody = (column: string) => z.object({ [column]: z.string() });
    expect(() => evolutionContract.channel(channel('project'), { createItem, updateBody: updateBody('courseSectionId') })).toThrow('courseSectionId');
    expect(() => evolutionContract.channel(channel('course'), { createItem, updateBody: updateBody('projectId') })).not.toThrow();
  });
});
