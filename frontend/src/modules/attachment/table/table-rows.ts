// review:unreviewed

import type { Attachment } from 'sdk';
import { zAttachment } from 'sdk/zod.gen';
import { parseBlocks, searchableTextFromBlocks } from 'shared/documents/text-from-block';
import { attachmentKindOf } from 'shared/file-kind';
import { foldText, matchesTerms, parseTerms } from 'shared/utils/text-match';
import type { AttachmentsSearch } from '~/modules/attachment/types';
import { shareStatus } from '~/modules/share/share-status';

const collator = new Intl.Collator();
const compareCodeUnits = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const foldedFieldsByRow = new WeakMap<Attachment, string[]>();

/** The fields the server searches, folded once per row object: a changed row is a new object. */
function searchFieldsOf(row: Attachment): string[] {
  const cached = foldedFieldsByRow.get(row);
  if (cached) return cached;
  // The server searches `keywords`, this text cut at a fixed length
  const keywords = searchableTextFromBlocks(parseBlocks(row.description) ?? []);
  const fields = [row.name, row.filename, row.contentType, keywords].map(foldText);
  foldedFieldsByRow.set(row, fields);
  return fields;
}

/** `rows` in `orderBy`'s order; the id breaks a tie in the same direction, as in the server's list. */
export function sortAttachments(rows: Attachment[], orderBy: AttachmentsSearch['orderBy']): Attachment[] {
  const [field, order = 'asc'] = orderBy.split(' ');
  const key = zAttachment.keyof().parse(field);
  const direction = order === 'asc' ? 1 : -1;
  // Timestamps are ISO strings: their code units order them, and a collator costs more per row
  const compare = key === 'createdAt' ? compareCodeUnits : collator.compare;
  return [...rows].sort((a, b) => direction * (compare(String(a[key]), String(b[key])) || compareCodeUnits(a.id, b.id)));
}

/** The rows the server's list returns for these filters, kept in the order of `rows`. */
export function filterAttachments(rows: Attachment[], { q, kinds, shared }: Pick<AttachmentsSearch, 'q' | 'kinds' | 'shared'>): Attachment[] {
  const terms = parseTerms(q);
  if (!terms.length && !kinds.length && !shared) return rows;
  return rows.filter(
    (row) =>
      (!kinds.length || kinds.includes(attachmentKindOf(row.contentType, row.filename))) &&
      (!shared || shareStatus(row) === 'active') &&
      (!terms.length || matchesTerms(searchFieldsOf(row), terms)),
  );
}
