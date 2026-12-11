// review status:unreviewed

import { faker } from '@faker-js/faker';
import { getTableName } from 'drizzle-orm';
import { actionToVerb, activityActions, appConfig, hierarchy } from 'shared';
import { generateMockActivityChannelIdColumns, mockPastIsoDate, mockTenantId, mockUuid, withFakerSeed } from '#/mocks';
import type { ActivityModel } from '#/modules/activities/activities-db';
import { getEntityTable } from '#/tables';

/** Deterministic per `key`. Schema is oneOf `entityType`/`resourceType`; this mock hardcodes `entityType`. */
export const mockActivity = (key = 'activity:default', overrides?: Partial<ActivityModel>): ActivityModel =>
  withFakerSeed(key, () => {
    const createdAt = mockPastIsoDate();
    const entityType = faker.helpers.arrayElement(appConfig.entityTypes);
    const tableName = getTableName(getEntityTable(entityType));
    const action = faker.helpers.arrayElement([...activityActions]);
    const verb = actionToVerb(action);

    return {
      id: mockUuid(),
      tenantId: mockTenantId(),
      actorId: mockUuid(),
      entityType,
      resourceType: null,
      action,
      tableName,
      type: `${entityType}.${verb}`,
      subjectId: mockUuid(),
      createdAt,
      changedFields: action === 'update' ? faker.helpers.arrayElements(['name', 'email', 'slug', 'description'], { min: 2, max: 4 }) : null,
      stx: null,
      ...generateMockActivityChannelIdColumns(),
      kind: hierarchy.isProduct(entityType) ? 'content' : 'admin',
      outcome: 'success',
      source: 'request',
      proofType: 'session',
      proofId: mockUuid(),
      requestId: mockUuid(),
      traceId: null,
      context: null,
      changes: null,
      details: null,
      ...overrides,
    };
  });
