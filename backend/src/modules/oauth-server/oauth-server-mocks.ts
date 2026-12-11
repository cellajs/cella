// review status:unreviewed

import { mockTenantId, mockUuid, withFakerSeed } from '#/mocks';
import { protectedResourceMetadata, type ResourceRef } from '#/modules/oauth-server/resources';

export const mockProtectedResourceResponse = (type: ResourceRef['type'] = 'api', key = `protectedResource:${type}`) =>
  withFakerSeed(key, () => {
    const tenantId = mockTenantId();
    return protectedResourceMetadata(type === 'mcp' ? { type, tenantId, organizationId: mockUuid() } : { type, tenantId });
  });
