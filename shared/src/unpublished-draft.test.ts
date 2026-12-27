// review:unreviewed

import { describe, expect, it } from 'vitest';
import { isUnpublishedDraft } from './unpublished-draft.ts';

describe('isUnpublishedDraft', () => {
  it('is true only for an explicit null publishedAt', () => {
    expect(isUnpublishedDraft({ publishedAt: null })).toBe(true);
    expect(isUnpublishedDraft({ publishedAt: '2026-07-01T00:00:00Z' })).toBe(false);
  });

  it('treats an absent column (tables without the lifecycle) as published', () => {
    const rowWithoutColumn = { id: 'row-1' };
    expect(isUnpublishedDraft(rowWithoutColumn)).toBe(false);
    expect(isUnpublishedDraft({ publishedAt: undefined })).toBe(false);
  });

  it('treats a missing row as published (fail-open to the engine, which fail-closes)', () => {
    expect(isUnpublishedDraft(null)).toBe(false);
    expect(isUnpublishedDraft(undefined)).toBe(false);
  });
});
