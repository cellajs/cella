// review status:unreviewed

import { faker } from '@faker-js/faker';

/** Fixed reference date that keeps mock dates deterministic. */
export const mockRefDate = new Date('2025-01-01T00:00:00.000Z');

/** Past `createdAt` and `updatedAt`; must run inside `withFakerSeed()`. */
export const mockTimestamps = (refDate = mockRefDate) => {
  const createdAt = faker.date.past({ refDate });
  return { createdAt: createdAt.toISOString(), updatedAt: faker.date.between({ from: createdAt, to: refDate }).toISOString() };
};
