// review status:unreviewed

interface BatchResponse<T> {
  results: T[];
  refusedIds: string[];
  refusalReasons?: Record<string, string[]>;
}

/** Matches `batchResponseSchema`. */
export const mockBatchResponse = <T>(mockFn: (key: string) => T, count = 2): BatchResponse<T> => ({
  results: Array.from({ length: count }, (_, i) => mockFn(`batch:${i}`)),
  refusedIds: [],
});
