// review status:unreviewed

/** Matches `listPageSchema` as a last page. */
export const mockListPage = <T>(mockFn: (key: string) => T, count = 2): { results: T[]; totalSize: number } => ({
  results: Array.from({ length: count }, (_, i) => mockFn(`item:${i}`)),
  totalSize: count,
});
