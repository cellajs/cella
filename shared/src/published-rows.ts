/**
 * True when the row is an unpublished draft. Strict `=== null`: a table without the
 * column yields `undefined` and is treated as published.
 */
export function isUnpublishedDraft(row: Record<string, unknown> | null | undefined): boolean {
  return row?.publishedAt === null;
}
