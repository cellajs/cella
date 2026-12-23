// review:unreviewed

import { faker } from '@faker-js/faker';
import { config } from 'shared/config/config.default';
import { mockListPage, mockTimestamps, mockUuid, withFakerSeed } from '#/mocks';
import { mockActorRef } from '#/schemas/entity-base-mocks';

export const mockTenantResponse = (key = 'tenant:default') =>
  withFakerSeed(key, () => {
    const name = faker.company.name();
    const timestamps = mockTimestamps();
    const id = mockUuid();
    return {
      id,
      kind: 'live' as const,
      status: 'active' as const,
      statusChangedAt: timestamps.createdAt,
      expiresAt: null,
      // The base config keeps the example the same in every mode `pnpm sdk` runs in.
      restrictions: config.defaultRestrictions,
      authMethods: [],
      createdBy: mockActorRef(`${key}:created-by`),
      updatedBy: null,
      ...timestamps,
      organization: {
        id,
        name,
        slug: faker.helpers.slugify(name).toLowerCase(),
        thumbnailUrl: null,
        entityType: 'organization' as const,
      },
    };
  });

export const mockTenantsPageResponse = (count = 2) => mockListPage(mockTenantResponse, count);
