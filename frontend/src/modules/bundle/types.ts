// review:unreviewed

import type { Bundle } from 'sdk';
import type { ChannelEntityType, ProductEntityType } from 'shared';
import type { BundleEntry, BundleFileEntry } from 'shared/bundle/entries';
import type { BundleManifest, BundleManifestContent } from 'shared/bundle/manifest';
import type { BundleTableCell } from '~/modules/bundle/helpers/spreadsheet-csv';
import type { VolumeRejection } from '~/modules/bundle/helpers/volumes';
import type { ZipRejection } from '~/modules/bundle/helpers/zip-to-disk';
import type { RowBase } from '~/query/lists/types';
import type { QueryOrgContext } from '~/query/types';

export type BundleManifestChannel = BundleManifest['channels'][number];

export type BundleSubset = NonNullable<BundleManifest['scope']['subset']>;

export interface BundleSectionContext {
  entityType: ProductEntityType | ChannelEntityType;
  /** The channel the export covers: the scope alone decides the documents' layout, not the rows the export holds. */
  scope: ChannelBundleScope;
  /** The section's `folder`, numbered when it collides with a path the bundle keeps. */
  folder: string;
  /** An attachment's file entry, its path unique in the bundle; null for an attachment this export did not read. */
  file: (attachmentId: string) => BundleFileEntry | null;
  /** The manifest's entry for a channel id; null when the manifest does not hold that channel. */
  channel: (id: string) => BundleManifestChannel | null;
}

/** How a product's or a channel's rows go into a bundle, declared on its module as `bundleSection`. */
export interface BundleSection {
  /** The record shape's version: a reader rejects a section whose version it does not know. */
  version: number;
  /** A fixed folder name for the documents; defaults to the type's name. */
  folder?: string;
  /** The row's line in the section's JSON Lines. */
  record: (row: RowBase) => Record<string, unknown>;
  /** The row's documents, each at a path of `safeFileName` segments, and the file entries they link. */
  documents: (row: RowBase, context: BundleSectionContext) => BundleEntry[];
  table?: BundleSectionTable;
}

/** Written only for a section with rows; a row whose `cells` throws is left out and counted. */
export interface BundleSectionTable {
  /** The CSV's base name, numbered when it repeats within one export. */
  name: string;
  columns: readonly string[];
  /** A value per column: a date as a `Date`, a list as its strings, null for an empty cell. */
  cells: (row: RowBase, context: BundleSectionContext) => readonly BundleTableCell[];
}

export interface ChannelBundleScope extends QueryOrgContext {
  entityType: ChannelEntityType;
  id: string;
  name: string;
}

/** A product type's existing rows read so far. */
export interface ChannelBundleProgress {
  entityType: ProductEntityType;
  rows: number;
}

/** Each level includes the level before it; only `files` stores the export on the server. */
export type ExportLevel = 'data' | 'documents' | 'files';

export interface ExportEntriesOptions {
  /**
   * Below `files` the browser zips the text itself and rejects any file entry; at `data` an app's `entries` yields the
   * records and tables alone, no document.
   */
  level: ExportLevel;
  signal: AbortSignal;
  onProgress: (progress: ChannelBundleProgress) => void;
}

/** An app passes its own `entries`, or takes `channelExportDefinition`. */
export interface ExportDefinition {
  /** The stored export's name and the zip's file name. */
  name: string;
  scope: ChannelBundleScope;
  /** Set when the export holds only part of its scope; the manifest records it. */
  subset?: BundleSubset;
  entries: (options: ExportEntriesOptions) => AsyncGenerator<BundleEntry, BundleManifestContent>;
}

export type ExportProgress =
  | { phase: 'reading'; entityType: ProductEntityType; rows: number }
  | { phase: 'planning' }
  | { phase: 'zipping'; done: number; total: number }
  | { phase: 'starting'; volume: number; volumes: number }
  | { phase: 'uploading'; volume: number; volumes: number; done: number; total: number };

export type ExportServerRejection =
  | 'bundle_limit_reached'
  | 'quota'
  | 'bundle_status'
  | 'invalid_request'
  | 'too_large'
  | 'bundle_unavailable'
  | 'packer_unavailable'
  | 'file_unreadable'
  | 'rate_limited';

/** `path` identifies the entry that caused the rejection, when a single entry did. */
export type ExportRejection =
  | { source: 'plan'; reason: VolumeRejection; path?: string }
  | { source: 'zip'; reason: ZipRejection; path: string }
  | { source: 'server'; reason: ExportServerRejection };

/** Told to the user: files the rows name that no export packs, and rows a section failed on. */
export interface ExportGaps {
  filesLeftOut: number;
  failedRows: number;
}

/** `not_saved` when the user closed the save picker. */
export type ExportOutcome =
  | ({ kind: 'saved' } & ExportGaps)
  | ({ kind: 'handed_over'; bundle: Bundle } & ExportGaps)
  | { kind: 'not_saved' }
  | { kind: 'rejected'; rejection: ExportRejection };
