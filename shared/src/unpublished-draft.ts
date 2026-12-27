// review:unreviewed

/** Only a `publishedAt` of `null` marks a draft: a row of a table without the column counts as published. */
export function isUnpublishedDraft(row: ({ publishedAt?: string | null } & object) | null | undefined): boolean {
  return row?.publishedAt === null;
}
