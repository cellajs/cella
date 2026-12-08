import { appConfig, type ChannelEntityType, type ProductEntityType } from 'shared';
import { blocksToMarkdown, escapeMarkdownText } from 'shared/bundle/blocks-to-markdown';
import { type BundleEntry, relativeHref, safeFileName } from 'shared/bundle/entries';
import { countDescriptionBlocks } from 'shared/documents/derive-description-core';
import { type DescriptionBlock, getInlineTextFromBlock, parseBlocks } from 'shared/documents/text-from-block';
import { asRecord, isRecord } from 'shared/utils/as-record';
import { getDeclaredBundleSection, getDeclaredChannelBundleSection } from '~/lib/entity-modules';
import type { BundleSection, BundleSectionContext } from '~/modules/bundle/types';
import type { ItemData } from '~/query/lists/types';

// A live row's tombstone fields are empty
const syncFields = new Set(['stx', 'seq', 'deletedAt', 'deletedBy']);

// What a read adds for its reader: their membership, the counts and members in `included`, and the cache's ancestor slugs
const channelReaderFields = new Set(['included', 'ancestorSlugs']);

const withoutKeys = (row: ItemData, ...sets: ReadonlySet<string>[]) =>
  Object.fromEntries(Object.entries(asRecord(row)).filter(([key]) => !sets.some((set) => set.has(key))));

const attachmentColumns = (entityType: BundleSectionContext['entityType']) =>
  appConfig.productEmbeddings
    .filter(({ hostProductType, embeddedProductType }) => hostProductType === entityType && embeddedProductType === 'attachment')
    .map(({ hostColumn }) => hostColumn);

const idsIn = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap((item) => (typeof item === 'string' ? [item] : isRecord(item) && typeof item.id === 'string' ? [item.id] : []))
    : [];

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

const firstBlockText = (blocks: DescriptionBlock[]) => {
  // A malformed first block has no title to match
  try {
    return oneLine(getInlineTextFromBlock(blocks[0]));
  } catch {
    return '';
  }
};

const descriptionBlocks = (fields: Record<string, unknown>) => (typeof fields.description === 'string' ? parseBlocks(fields.description) : null);

const heldFileIds = (entityType: BundleSectionContext['entityType'], fields: Record<string, unknown>, blocks: DescriptionBlock[] | null) =>
  new Set([
    ...(blocks ? countDescriptionBlocks(blocks).attachments : []),
    ...attachmentColumns(entityType).flatMap((column) => idsIn(fields[column])),
  ]);

/** The files a row names in its description's media blocks and its attachment embedding columns: what an export reads ahead. */
export const fileIdsOf = (entityType: ProductEntityType, row: ItemData): string[] => {
  const fields = asRecord(row);
  return [...heldFileIds(entityType, fields, descriptionBlocks(fields))];
};

const documents = (row: ItemData, { folder, entityType, file }: BundleSectionContext): BundleEntry[] => {
  const fields = asRecord(row);
  const blocks = descriptionBlocks(fields);
  const files = [...heldFileIds(entityType, fields, blocks)].flatMap((attachmentId) => file(attachmentId) ?? []);

  const name = typeof fields.name === 'string' ? oneLine(fields.name) : '';
  if (!name || !blocks) return files;

  const path = `${folder}/${safeFileName(name)}.md`;
  const [title] = blocks;
  // A title document holds the name in its first block, whose children stay
  const body = firstBlockText(blocks) === name ? [...(Array.isArray(title?.children) ? title.children : []), ...blocks.slice(1)] : blocks;
  const markdown = blocksToMarkdown(body, {
    resolveFile: (attachmentId) => {
      const entry = file(attachmentId);
      return entry && relativeHref(path, entry.path);
    },
  });
  const text = [`---\nid: ${JSON.stringify(row.id)}\n---`, `# ${escapeMarkdownText(name)}`, markdown].filter(Boolean).join('\n\n');
  return [{ path, text: `${text}\n` }, ...files];
};

/** The section of a product whose module declares none: its row without sync fields, a Markdown document per named row with a block description. */
export const defaultBundleSection: BundleSection = {
  version: 1,
  record: (row) => withoutKeys(row, syncFields),
  documents,
};

export const getBundleSection = (entityType: ProductEntityType): BundleSection => getDeclaredBundleSection(entityType) ?? defaultBundleSection;

/** The section of a channel whose module declares none: its stored row as its record, nothing its reader's read adds, and no documents. */
export const defaultChannelBundleSection: BundleSection = {
  version: 1,
  record: (row) => withoutKeys(row, syncFields, channelReaderFields),
  documents: () => [],
};

export const getChannelBundleSection = (entityType: ChannelEntityType): BundleSection =>
  getDeclaredChannelBundleSection(entityType) ?? defaultChannelBundleSection;
