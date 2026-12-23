// review:unreviewed

import { mockUuid, withFakerSeed } from '#/mocks';
import { protectedResourceMetadata, type ResourceRef } from '#/modules/oauth-server/resources';

export const mockProtectedResourceResponse = (type: ResourceRef['type'] = 'api', key = `protectedResource:${type}`) =>
  withFakerSeed(key, () => protectedResourceMetadata({ type, organizationId: mockUuid() }));
