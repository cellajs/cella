// review:unreviewed

import { faker } from '@faker-js/faker';
import { mockListPage, mockPastIsoDate, mockUuid, withFakerSeed } from '#/mocks';
import type { SubmissionModel } from '#/modules/submissions/submissions-db';

const mockSubmission = (key = 'submission:default'): SubmissionModel =>
  withFakerSeed(key, () => ({
    id: mockUuid(),
    email: faker.internet.email().toLowerCase(),
    kind: 'contact' as const,
    message: faker.lorem.sentence(),
    createdAt: mockPastIsoDate(),
    emailedAt: null,
  }));

export const mockSubmissionResponse = (key = 'submission:default') => {
  const { emailedAt: _, ...submission } = mockSubmission(key);
  return { ...submission, invited: false };
};

export const mockSubmissionsPageResponse = (count = 2) => mockListPage(mockSubmissionResponse, count);
