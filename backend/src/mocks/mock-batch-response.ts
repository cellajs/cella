// review:unreviewed

import { withFakerSeed } from '#/mocks/faker-seed';
import { mockUuid } from '#/mocks/mock-ids';
import type { BatchRejections } from '#/schemas';

/** The response of a batch operation that gives no reasons. */
export const mockBatchRejectionsResponse = () => withFakerSeed('batch-rejections:default', () => ({ rejectedIds: [mockUuid()] }));

/** Matches `batchResponseSchema`. */
export const mockBatchResponse = <T>(mockFn: (key: string) => T, count = 2): BatchRejections & { results: T[] } => ({
  results: Array.from({ length: count }, (_, i) => mockFn(`batch:${i}`)),
  rejectedIds: [],
});
