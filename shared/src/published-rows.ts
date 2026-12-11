// review status:unreviewed

/** Only a `publishedAt` of `null` marks a draft: a row of a table without the column counts as published. */
export function isUnpublishedDraft(row: Record<string, unknown> | null | undefined): boolean {
  return row?.publishedAt === null;
}
