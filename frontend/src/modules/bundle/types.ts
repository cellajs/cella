import type { Bundle } from 'sdk';
import type { ChannelEntityType, ProductEntityType } from 'shared';
import type { BundleEntry, BundleFileEntry, BundleFileVariant } from 'shared/bundle/entries';
import type { BundleManifest, BundleManifestContent } from 'shared/bundle/manifest';
import type { BundleTableCell, BundleTableWriter } from 'shared/bundle/tables';
import type { VolumeRefusal } from 'shared/bundle/volumes';
import type { ZipRefusal } from '~/modules/bundle/on-demand/zip-to-disk';
import type { ItemData } from '~/query/basic/types';

export type BundleManifestChannel = BundleManifest['channels'][number];

export type BundleSubset = NonNullable<BundleManifest['scope']['subset']>;

/** What a section's documents and table cells read of the bundle they go into. */
export interface BundleSectionContext {
  entityType: ProductEntityType | ChannelEntityType;
  /** The channel the export covers: the same scope lays out its documents the same way, whichever rows it holds. */
  scope: ChannelBundleScope;
  /** The section's document folder: its declared `folder`, or a numbered one where that meets a path the bundle keeps. */
  folder: string;
  /** The file entry of an attachment read in this export, its path unique in the bundle; null for any other. */
  file: (attachmentId: string, variant?: BundleFileVariant) => BundleFileEntry | null;
  /** The manifest's entry of a channel, such as the project a row names by id; null for one the manifest does not hold. */
  channel: (id: string) => BundleManifestChannel | null;
}

/** How a product's or a channel's rows go into a bundle, declared on its module as `bundleSection`. */
export interface BundleSection {
  /** Of the record's shape: a reader refuses a section of a version it does not know. */
  version: number;
  /** The folder its documents go in, a fixed name such as `tasks`; the type's name where it declares none. */
  folder?: string;
  /** The row's line in the section's JSON Lines. */
  record: (row: ItemData) => Record<string, unknown>;
  /** The row's documents, each at a path of `safeFileName` segments, and the file entries they link. */
  documents: (row: ItemData, context: BundleSectionContext) => BundleEntry[];
  /** A spreadsheet of the section's rows, in whatever format the export's table writer writes: a CSV unless the app sets another. */
  table?: BundleSectionTable;
}

/** A section's spreadsheet: written for a section with rows, a row whose cells throw left out and counted. */
export interface BundleSectionTable {
  /** The file's base name, and the sheet's name in a file of several: `tasks` is `tasks.csv`; a repeat in one export is numbered. */
  name: string;
  columns: readonly string[];
  /** A value per column, which the writer formats: a date as a `Date`, a list as its strings, null for an empty cell. */
  cells: (row: ItemData, context: BundleSectionContext) => readonly BundleTableCell[];
}

/** How exports write tables: undefined for a CSV each, null for none, or a loader that keeps the app's writer off the boot path. */
export type TableWriterSetting = (() => Promise<BundleTableWriter>) | null | undefined;

/** The channel an export covers: the organization or a channel below it. */
export interface ChannelBundleScope {
  tenantId: string;
  organizationId: string;
  entityType: ChannelEntityType;
  id: string;
  name: string;
}

/** A product type's live rows read so far; `skipped` once the server refused to read it. */
export type ChannelBundleProgress = { entityType: ProductEntityType; rows: number; skipped?: 'forbidden' };

export interface ExportEntriesOptions {
  /** False asks for no file entries: the browser then zips the text itself, and refuses a file entry. */
  includeFiles: boolean;
  /** False asks for the records and tables alone: an app's own `entries` must then yield no document and no file entry. */
  includeDocuments: boolean;
  signal: AbortSignal;
  onProgress: (progress: ChannelBundleProgress) => void;
}

/** What an export holds and where it comes from: an app passes its own `entries`, or takes `channelExportDefinition`. */
export interface ExportDefinition {
  /** The stored export's name and the zip's file name. */
  name: string;
  scope: ChannelBundleScope;
  /** Set when the export holds only part of its scope, with the product type it narrows where one does; the manifest says so. */
  subset?: BundleSubset;
  entries: (options: ExportEntriesOptions) => AsyncGenerator<BundleEntry, BundleManifestContent>;
}

export type ExportProgress =
  | { phase: 'reading'; entityType: ProductEntityType; rows: number }
  | { phase: 'planning' }
  | { phase: 'zipping'; done: number; total: number }
  | { phase: 'starting'; volume: number; volumes: number }
  | { phase: 'uploading'; volume: number; volumes: number; done: number; total: number };

/** A refusal the server answers with, by reason; `detail` holds its `state` or `reason` where it gives one. */
export type ExportServerRefusal =
  | 'bundle_limit_reached'
  | 'quota'
  | 'bundle_state'
  | 'invalid_request'
  | 'bundle_unavailable'
  | 'packer_unavailable'
  | 'file_unreadable'
  | 'rate_limited';

/** Why an export did not go ahead: its plan, the browser zip or the server refused it. `path` names the entry, where one is to blame. */
export type ExportRefusal =
  | { source: 'plan'; reason: VolumeRefusal; path?: string }
  | { source: 'zip'; reason: ZipRefusal; path: string }
  | { source: 'server'; reason: ExportServerRefusal; detail?: string };

/** What a run tells the user of: files the rows name that no export packs, rows a section failed on in its record, documents or table. */
export type ExportGaps = { filesLeftOut: number; failedRows: number };

/** `not_saved` when the user closed the save picker. */
export type ExportOutcome =
  | ({ kind: 'saved'; entries: number; bytes: number } & ExportGaps)
  | ({ kind: 'handed_over'; bundle: Bundle } & ExportGaps)
  | { kind: 'not_saved' }
  | { kind: 'refused'; refusal: ExportRefusal };
