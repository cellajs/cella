// review:unreviewed

import { mockTimestamps, mockUuid, withFakerSeed } from '#/mocks';
import { mockActorRef } from '#/schemas/entity-base-mocks';

export const mockConnectionResponse = (key = 'connection:default') =>
  withFakerSeed(key, () => ({
    id: mockUuid(),
    organizationId: mockUuid(),
    kind: 'sso' as const,
    federation: 'surfconext',
    issuer: null,
    clientId: null,
    claimValues: ['uu.nl'],
    name: 'Utrecht University',
    status: 'active' as const,
    jitProvisioning: true,
    config: { idpEntityIds: ['https://login.uu.nl/nidp/saml2/metadata'] },
    createdBy: mockActorRef(`${key}:created-by`),
    updatedBy: null,
    ...mockTimestamps(),
  }));
