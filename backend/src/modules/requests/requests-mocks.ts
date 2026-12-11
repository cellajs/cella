// review status:unreviewed

import { faker } from '@faker-js/faker';
import { mockListPage, mockPastIsoDate, mockUuid, withFakerSeed } from '#/mocks';
import type { RequestModel } from '#/modules/requests/requests-db';

const mockRequest = (key = 'request:default'): RequestModel =>
  withFakerSeed(key, () => ({
    id: mockUuid(),
    email: faker.internet.email().toLowerCase(),
    kind: 'contact' as const,
    message: faker.lorem.sentence(),
    createdAt: mockPastIsoDate(),
    emailedAt: null,
  }));

export const mockRequestResponse = (key = 'request:default') => {
  const { emailedAt: _, ...request } = mockRequest(key);
  return { ...request, invited: false };
};

export const mockRequestsPageResponse = (count = 2) => mockListPage(mockRequestResponse, count);
