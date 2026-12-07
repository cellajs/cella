import { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import { describe, expect, it } from 'vitest';
import { evolutionContract } from '#/core/schema-evolution/evolution-contract';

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
