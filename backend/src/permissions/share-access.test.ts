// review:unreviewed

import { appConfig, checkAccess, hierarchy, type ProductEntityType, rowToCheck, visitorViews } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { describe, expect, it } from 'vitest';
import { generateMockEntityChannelIdColumns } from '#/mocks';
import { accessFrom, membershipActorVars } from '#/permissions/access';

const shareableTypes = appConfig.productEntityTypes.filter((type) => visitorViews[type]);

/** A link code opens its own existing row to a visitor while the row is shared, for read alone, and no other row to anyone. */
describe.each(shareableTypes)('a share of a %s row', (entityType: ProductEntityType) => {
  const code = '4k2v9q7m1x0b3h';
  const now = new Date();
  const row = (fields: Record<string, unknown> = {}) =>
    rowToCheck(entityType, {
      id: generateId(),
      ...generateMockEntityChannelIdColumns(entityType),
      createdBy: generateId(),
      deletedAt: null,
      publishedAt: now.toISOString(),
      shared: true,
      linkCode: code,
      shareEndsAt: null,
      ...fields,
    });
  const visitor = (linkCode?: string) => accessFrom({ var: { linkCode } });

  it('opens the row to a visitor who presents its code, for read alone', () => {
    const toCheck = row({ shareEndsAt: new Date(now.getTime() + 60_000).toISOString() });
    expect(checkAccess(visitor(code), 'read', toCheck).allowed).toBe(true);
    for (const action of ['update', 'delete'] as const) expect(checkAccess(visitor(code), action, toCheck).allowed, action).toBe(false);
  });

  const rejections: [string, ReturnType<typeof row>, string | undefined][] = [
    ["another row's code", row({ linkCode: '7p3n8r2t6w5y1d' }), code],
    ['a row that is not shared', row({ shared: false }), code],
    ['a changed character', row(), `${code.slice(0, -1)}c`],
    ['no code', row(), undefined],
    ['a passed end', row({ shareEndsAt: new Date(now.getTime() - 1000).toISOString() }), code],
    ['a deleted row', row({ deletedAt: now.toISOString() }), code],
  ];
  // A type without drafts has no unpublished row.
  if (hierarchy.canDraft(entityType)) rejections.push(['an unpublished draft', row({ publishedAt: null }), code]);

  it.each(rejections)('rejects a visitor with %s', (_case, toCheck, presented) => {
    expect(checkAccess(visitor(presented), 'read', toCheck).allowed).toBe(false);
  });

  it("never widens a signed-in actor's read, whatever code its request presents", () => {
    const actor = accessFrom({ var: { ...membershipActorVars(generateId(), []), linkCode: code } });
    expect(checkAccess(actor, 'read', row()).allowed).toBe(false);
  });
});
