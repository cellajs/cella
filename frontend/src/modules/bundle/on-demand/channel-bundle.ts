import { appConfig, type ChannelEntityType, hierarchy, isSwitchOn, type ProductEntityType } from 'shared';
import { csvValue, spreadsheetCsv } from 'shared/bundle/csv';
import {
  type BundleEntry,
  type BundleFileEntry,
  type BundleFileVariant,
  isFileEntry,
  safeFileName,
  safePath,
  takenPaths,
  uniquePath,
} from 'shared/bundle/entries';
import { jsonLinesParts } from 'shared/bundle/finish-bundle';
import { dataPartBytes } from 'shared/bundle/limits';
import { type BundleManifest, type BundleManifestContent, bundleReservedPaths } from 'shared/bundle/manifest';
import { asRecord, isRecord } from 'shared/utils/as-record';
import { isSignableFile } from 'shared/utils/storage-key';
import { ApiError } from '~/lib/api';
import { getChannelListQuery, getChannelReader } from '~/lib/entity-modules';
import { fetchAttachment } from '~/modules/attachment/query';
import { isGone, readAllRows } from '~/modules/bundle/on-demand/read-all-rows';
import { defaultBundleSection, defaultChannelBundleSection, fileIdsOf, getBundleSection, getChannelBundleSection } from '~/modules/bundle/sections';
import type {
  BundleManifestChannel,
  BundleSection,
  BundleSectionContext,
  BundleSectionTable,
  ChannelBundleProgress,
  ChannelBundleScope,
} from '~/modules/bundle/types';
import type { EnrichedChannel } from '~/modules/entities/types';
import { getEntityListFetch, getEntityRangeFetch } from '~/query/basic/entity-query-registry';
import { readRequest } from '~/query/basic/read-whole-list';
import type { ItemData } from '~/query/basic/types';
import { queryClient } from '~/query/query-client';
import type { ChannelListQuery, PageParam, QueryData } from '~/query/types';

type ChannelBundleOptions = Pick<RowsBundleOptions, 'includeFiles' | 'includeDocuments' | 'signal'> & {
  onProgress?: (progress: ChannelBundleProgress) => void;
};

type ManifestPerson = BundleManifest['people'][number];

type ChannelRead = { channel: BundleManifestChannel; row: ItemData | null };

type SectionRows = { entityType: BundleSectionContext['entityType']; rows: readonly ItemData[]; section: BundleSection; fallback: BundleSection };

const byId = (a: ItemData, b: ItemData) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const isForbidden = (error: unknown) => error instanceof ApiError && error.status === 403;

const stringField = (row: object, key: string) => {
  const value = asRecord(row)[key];
  return typeof value === 'string' && value ? value : null;
};

const fileKey = (attachmentId: string, variant: BundleFileVariant) => `${attachmentId}:${variant}`;

const channelTypesBelow = (entityType: ChannelEntityType) => hierarchy.getOrderedDescendants(entityType).filter(hierarchy.isChannel);

// `data/` holds the records and `files/` the attachments: documents in either would mix with them
const reservedFolders = new Set(['data', 'files', ...bundleReservedPaths.map((path) => path.split('/')[0])]);

/** Whether the server signs the attachment's `variant`, by the predicate its volume start applies. */
const isPackable = (row: ItemData, variant: BundleFileVariant, organizationId: string) => {
  const { keys, bucketName } = asRecord(row);
  if (!isRecord(keys) || typeof keys.original !== 'string' || typeof bucketName !== 'string') return false;
  return isSignableFile({ keys: { ...keys, original: keys.original }, bucketName, organizationId }, variant);
};

/** A writer or another person a row names, as `ActorRef` or a user object. */
const isPerson = (value: unknown): value is ManifestPerson =>
  isRecord(value) &&
  typeof value.id === 'string' &&
  typeof value.name === 'string' &&
  (value.kind === 'user' || value.kind === 'service' || value.entityType === 'user');

const addPeople = (row: ItemData, people: Map<string, ManifestPerson>) => {
  for (const value of Object.values(asRecord(row))) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (isPerson(item) && !people.has(item.id)) people.set(item.id, { id: item.id, name: item.name });
    }
  }
};

/** Every page of a channel list, read through its own query function: the cache, and the toast its errors raise there, stay out. */
async function readChannelList(listQuery: ChannelListQuery, organizationId: string, signal: AbortSignal): Promise<EnrichedChannel[]> {
  const { queryFn, queryKey, meta, initialPageParam, getNextPageParam } = listQuery({ organizationId });
  if (typeof queryFn !== 'function') return [];
  const pages: QueryData<EnrichedChannel>[] = [];
  const pageParams: PageParam[] = [];
  for (let pageParam: PageParam | null | undefined = initialPageParam; pageParam !== undefined && pageParam !== null; ) {
    const request = { client: queryClient, queryKey, meta, signal, pageParam, direction: 'forward' as const };
    const page = await readRequest(async () => queryFn(request), signal);
    pages.push(page);
    pageParams.push(pageParam);
    pageParam = getNextPageParam(page, pages, pageParam, pageParams);
  }
  return pages.flatMap(({ results }) => results);
}

/**
 * A channel's row; null without a read, or when it is denied or finds the channel gone, which the manifest then lists without a name.
 * @throws any other failure that outlasts the retries: an export never leaves out a channel it could have read.
 */
async function readChannelRow(entityType: ChannelEntityType, { tenantId, organizationId }: ChannelBundleScope, id: string, signal: AbortSignal) {
  const readOne = getChannelReader(entityType);
  if (!readOne) return null;
  try {
    return await readRequest(() => readOne({ tenantId, organizationId, id }), signal);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 403 || error.status === 404)) return null;
    throw error;
  }
}

async function readListedChannels(scope: ChannelBundleScope, signal: AbortSignal): Promise<Map<string, ChannelRead>> {
  const scopeRow = await readChannelRow(scope.entityType, scope, scope.id, signal);
  const channels = new Map<string, ChannelRead>([
    [scope.id, { channel: { entityType: scope.entityType, id: scope.id, name: scope.name, parentId: null }, row: scopeRow }],
  ]);
  for (const entityType of channelTypesBelow(scope.entityType)) {
    const listQuery = getChannelListQuery(entityType);
    if (!listQuery) continue;
    const parentType = hierarchy.getParent(entityType);
    const parentColumn = parentType ? appConfig.entityIdColumnKeys[parentType] : null;
    const rows = await readChannelList(listQuery, scope.organizationId, signal).catch((error) => {
      if (isForbidden(error)) return [];
      throw error;
    });
    for (const row of rows) {
      // An organization's lists hold its channels alone
      if (scope.entityType !== 'organization' && !hierarchy.isAtOrInside(entityType, asRecord(row), scope.id)) continue;
      channels.set(row.id, { channel: { entityType, id: row.id, name: row.name, parentId: parentColumn && stringField(row, parentColumn) }, row });
    }
  }
  return channels;
}

/** The listed channels, and every channel at or below the scope a row names, such as one an organization admin reads without being its member. */
async function manifestChannels(
  scope: ChannelBundleScope,
  rowsByType: ReadonlyMap<ProductEntityType, readonly ItemData[]>,
  signal: AbortSignal,
): Promise<ChannelRead[]> {
  const channels = await readListedChannels(scope, signal);
  const below = new Set<string>(channelTypesBelow(scope.entityType));
  const unnamed = new Map<string, { entityType: ChannelEntityType; parentId: string | null }>();
  for (const [productType, rows] of rowsByType) {
    const channelTypes = hierarchy.getOrderedAncestors(productType).filter((type) => hierarchy.isChannel(type) && below.has(type));
    for (const row of rows) {
      for (const entityType of channelTypes) {
        const id = stringField(row, appConfig.entityIdColumnKeys[entityType]);
        if (!id || channels.has(id) || unnamed.has(id)) continue;
        const parentType = hierarchy.getParent(entityType);
        unnamed.set(id, { entityType, parentId: parentType ? stringField(row, appConfig.entityIdColumnKeys[parentType]) : null });
      }
    }
  }
  for (const [id, { entityType, parentId }] of unnamed) {
    const row = await readChannelRow(entityType, scope, id, signal);
    channels.set(id, { channel: { entityType, id, name: row?.name ?? null, parentId }, row });
  }
  return [...channels.values()];
}

/** Attachment rows read one by one up to this many asks; more read the organization's list once. */
const filesByIdLimit = 10;

/** The live attachment rows among `ids` that the caller reads, wherever in the organization they are homed. */
async function readAttachmentRows({ tenantId, organizationId }: ChannelBundleScope, ids: string[], signal: AbortSignal): Promise<ItemData[]> {
  const wanted = new Set(ids);
  if (wanted.size > filesByIdLimit)
    return (await readAllRows('attachment', { tenantId, organizationId }, { signal })).filter(({ id }) => wanted.has(id));
  const rows: ItemData[] = [];
  for (const attachmentId of wanted) {
    signal.throwIfAborted();
    // Null when it is gone, denied or the read failed: the export counts it as left out
    const row = await fetchAttachment(tenantId, organizationId, attachmentId);
    if (row && !isGone(row)) rows.push(row);
  }
  return rows;
}

/** The generic export of a channel: yields the JSON Lines, documents and files of its channels and of each readable product type, and returns the manifest content. */
export async function* channelBundleEntries(
  scope: ChannelBundleScope,
  { includeFiles = true, includeDocuments = true, signal = new AbortController().signal, onProgress }: ChannelBundleOptions = {},
): AsyncGenerator<BundleEntry, BundleManifestContent> {
  const createdAt = new Date().toISOString();
  const { tenantId, organizationId } = scope;
  const channelId = scope.entityType === 'organization' ? undefined : scope.id;

  // Export archives are their creator's copies of the channel, never part of it
  const productTypes = appConfig.productEntityTypes.filter(
    (entityType) => entityType !== 'bundle' && isSwitchOn({ product: entityType }) && hierarchy.hasAncestor(entityType, scope.entityType),
  );
  const rowsByType = new Map<ProductEntityType, ItemData[]>();
  const skipped: BundleManifestContent['skipped'] = [];
  for (const entityType of productTypes) {
    // Without both reads no reader can tell it holds every row: the manifest names the type it left out
    if (!getEntityRangeFetch(entityType) || !getEntityListFetch(entityType)) {
      skipped.push({ entityType, reason: 'unreadable' });
      continue;
    }
    try {
      const rows = await readAllRows(
        entityType,
        { tenantId, organizationId, channelId },
        { signal, onProgress: (rows) => onProgress?.({ entityType, rows }) },
      );
      rowsByType.set(entityType, rows);
    } catch (error) {
      if (!isForbidden(error)) throw error;
      skipped.push({ entityType, reason: 'forbidden' });
      onProgress?.({ entityType, rows: 0 });
    }
  }
  return yield* rowsBundleEntries(scope, rowsByType, { createdAt, skipped, includeFiles, includeDocuments, signal });
}

interface RowsBundleOptions {
  /**
   * The manifest's channels, the scope first, which the export holds no rows of; without them, the scope's lists and every
   * channel at or below it a row names, each with its row as a section of its channel type where one was read.
   */
  channels?: BundleManifestChannel[];
  /** Product types the caller left out of `rowsByType`, and why. */
  skipped?: BundleManifestContent['skipped'];
  /** False leaves every file out: documents then show a file by its name. */
  includeFiles?: boolean;
  /** False writes the records and tables alone: no documents, and no files. */
  includeDocuments?: boolean;
  /** When the first read began: every change before it is in the export. */
  createdAt?: string;
  signal?: AbortSignal;
}

/** Each row once, its last read winning, in id order: creation order for UUID v7, so two exports of the same rows read alike. */
const uniqueRows = (rows: readonly ItemData[]) => [...new Map(rows.map((row) => [row.id, row])).values()].sort(byId);

/** The table's CSV text: a row whose cells throw is left out and added to `failed`. */
const tableCsv = (table: BundleSectionTable, rows: readonly ItemData[], context: BundleSectionContext, failed: Set<string>) => {
  const cells = rows.flatMap((row) => {
    try {
      return [table.cells(row, context)];
    } catch {
      failed.add(row.id);
      return [];
    }
  });
  return spreadsheetCsv(
    table.columns,
    cells.map((row) => row.map(csvValue)),
  );
};

const channelSectionRows = (scope: ChannelBundleScope, reads: readonly ChannelRead[]): SectionRows[] =>
  [scope.entityType, ...channelTypesBelow(scope.entityType)].flatMap((entityType) => {
    const rows = uniqueRows(reads.flatMap(({ channel, row }) => (row && channel.entityType === entityType ? [row] : [])));
    return rows.length > 0 ? [{ entityType, rows, section: getChannelBundleSection(entityType), fallback: defaultChannelBundleSection }] : [];
  });

/** A bundle of rows already read, such as a selection's: yields its entries and returns the manifest content. */
export async function* rowsBundleEntries(
  scope: ChannelBundleScope,
  givenRows: ReadonlyMap<ProductEntityType, readonly ItemData[]>,
  {
    channels: givenChannels,
    skipped = [],
    includeFiles: filesAsked = true,
    includeDocuments = true,
    createdAt = new Date().toISOString(),
    signal = new AbortController().signal,
  }: RowsBundleOptions = {},
): AsyncGenerator<BundleEntry, BundleManifestContent> {
  const { organizationId } = scope;
  const includeFiles = filesAsked && includeDocuments;
  const rowsByType = new Map([...givenRows].map(([entityType, rows]) => [entityType, uniqueRows(rows)]));

  // The documents of a row whose file is homed elsewhere link it once it is read here
  if (includeFiles) {
    const known = new Set((rowsByType.get('attachment') ?? []).map(({ id }) => id));
    const named = [...rowsByType].flatMap(([entityType, rows]) => rows.flatMap((row) => fileIdsOf(entityType, row)));
    const missing = [...new Set(named.filter((id) => !known.has(id)))];
    const read = missing.length > 0 ? await readAttachmentRows(scope, missing, signal) : [];
    if (read.length > 0) rowsByType.set('attachment', uniqueRows([...(rowsByType.get('attachment') ?? []), ...read]));
  }

  const channelReads = givenChannels ? givenChannels.map((channel) => ({ channel, row: null })) : await manifestChannels(scope, rowsByType, signal);
  signal.throwIfAborted();
  const channels = channelReads.map(({ channel }) => channel);
  const channelsById = new Map(channels.map((channel) => [channel.id, channel]));

  const taken = takenPaths();
  for (const path of bundleReservedPaths) uniquePath(path, taken);
  const folders = takenPaths();
  for (const name of reservedFolders) uniquePath(name, folders);

  // A file the export holds is one of its attachment rows: the packer refuses any other
  const attachments = new Map(includeFiles ? (rowsByType.get('attachment') ?? []).map((row) => [row.id, row]) : []);
  const files = new Map<string, BundleFileEntry>();
  // Each file asked for and not packed: no row the caller reads, or one the server cannot sign
  const leftOut = new Set<string>();
  const file: BundleSectionContext['file'] = (attachmentId, variant = 'original') => {
    const key = fileKey(attachmentId, variant);
    const known = files.get(key);
    if (known) return known;
    const row = attachments.get(attachmentId);
    if (!row || !isPackable(row, variant, organizationId)) {
      if (includeFiles) leftOut.add(key);
      return null;
    }
    const { size } = asRecord(row);
    const entry: BundleFileEntry = {
      path: uniquePath(`files/${safeFileName(stringField(row, 'filename') ?? row.id)}`, taken),
      attachmentId,
      ...(variant !== 'original' && { variant }),
      // The row's size is the original's
      ...(variant === 'original' && typeof size === 'number' && { bytes: size }),
    };
    files.set(key, entry);
    return entry;
  };

  const people = new Map<string, ManifestPerson>();
  const sections: BundleManifestContent['sections'] = [];
  const yieldedFiles = new Set<string>();
  const channel: BundleSectionContext['channel'] = (id) => channelsById.get(id) ?? null;

  const productSections = [...rowsByType].map(
    ([entityType, rows]): SectionRows => ({
      entityType,
      rows,
      section: getBundleSection(entityType),
      fallback: defaultBundleSection,
    }),
  );

  for (const { entityType, rows, section, fallback } of [...channelSectionRows(scope, channelReads), ...productSections]) {
    // A row the section fails on keeps the row itself as its record, and goes without the documents or table row that failed
    const failed = new Set<string>();
    const records = rows.map((row) => {
      try {
        return section.record(row);
      } catch {
        failed.add(row.id);
        return fallback.record(row);
      }
    });
    // A type without rows writes no part: its section says so with an empty `data`
    const data = jsonLinesParts(records, dataPartBytes).map((text, index, all) => ({
      path: uniquePath(all.length === 1 ? `data/${entityType}.jsonl` : `data/${entityType}-${index + 1}.jsonl`, taken),
      text,
    }));
    yield* data;

    const context = { entityType, scope, folder: uniquePath(safeFileName(section.folder ?? entityType), folders), file, channel };
    // Two sections naming one table write two files, the second numbered
    const table =
      section.table && rows.length > 0
        ? { path: uniquePath(safePath(`${section.table.name}.csv`), taken), text: tableCsv(section.table, rows, context, failed) }
        : null;
    if (table) yield table;

    for (const row of rows) addPeople(row, people);
    for (const row of includeDocuments ? rows : []) {
      signal.throwIfAborted();
      let entries: BundleEntry[];
      try {
        entries = section.documents(row, context);
      } catch {
        failed.add(row.id);
        continue;
      }
      for (const entry of entries) {
        if (!isFileEntry(entry)) {
          // A repeat is numbered in its own folder, which keeps a document's relative links
          yield { path: uniquePath(safePath(entry.path), taken), text: entry.text };
          continue;
        }
        // Only a file entry that `file` placed is packed
        const key = fileKey(entry.attachmentId, entry.variant ?? 'original');
        const placed = files.get(key);
        if (!placed || yieldedFiles.has(key)) continue;
        yieldedFiles.add(key);
        yield placed;
      }
    }
    sections.push({
      entityType,
      version: section.version,
      count: rows.length,
      data: data.map(({ path }) => path),
      ...(table && { table: table.path }),
      ...(failed.size > 0 && { failedRows: failed.size }),
    });
  }

  return {
    createdAt,
    scope: { entityType: scope.entityType, id: scope.id, name: scope.name },
    channels,
    people: [...people.values()],
    sections,
    skipped,
    ...(leftOut.size > 0 && { filesLeftOut: leftOut.size }),
    ...(!includeDocuments && { dataOnly: true }),
  };
}
