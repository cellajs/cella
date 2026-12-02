import type { Bundle, StartBundleVolumeResponse } from 'sdk';
import { type BundleEntry, isFileEntry, safeFileName, utf8Length } from 'shared/bundle/entries';
import { collectBundle, finishBundle } from 'shared/bundle/finish-bundle';
import { browserZipLimits, bundleLimits } from 'shared/bundle/limits';
import type { BundleManifestContent } from 'shared/bundle/manifest';
import type { BundleVolume } from 'shared/bundle/volumes';
import { generateId } from 'shared/utils/entity-id';
import { ApiError, gatewayStatuses } from '~/lib/api';
import { reportHandledError } from '~/lib/monitoring';
import { uploadVolumeTexts } from '~/modules/bundle/on-demand/upload-volume-texts';
import { ZipRefusedError, zipToDisk } from '~/modules/bundle/on-demand/zip-to-disk';
import { createBundleOf, discardBundle, startBundleVolumeOf } from '~/modules/bundle/query';
import type { ExportDefinition, ExportGaps, ExportOutcome, ExportProgress, ExportRefusal, ExportServerRefusal } from '~/modules/bundle/types';
import { openZipTarget, type ZipTarget } from '~/modules/bundle/zip-target';
import { pause } from '~/query/basic/read-whole-list';
import { isNetworkError } from '~/query/offline/network-retry';
import { createStxForCreate } from '~/query/offline/stx-utils';

export interface RunExportOptions {
  includeFiles: boolean;
  /** False asks the definition for the records and tables alone, and no files; an app's own `entries` must honour it. Defaults to true. */
  includeDocuments?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: ExportProgress) => void;
}

const startRetryDelaysMs = [1000, 2000, 4000, 8000];

const zipFileName = (definition: ExportDefinition) => `${safeFileName(definition.name)}.zip`;

const textOf = (value: unknown) => (typeof value === 'string' ? value : undefined);

/** The refusal an API error stands for, or null for a failure of another kind. */
export function serverRefusalOf(error: unknown): ExportRefusal | null {
  if (!(error instanceof ApiError)) return null;
  const refused = (reason: ExportServerRefusal, detail?: string): ExportRefusal => ({ source: 'server', reason, ...(detail && { detail }) });
  if (error.status === 429) return refused('rate_limited');
  if (error.type === 'bundle_limit_reached') return refused('bundle_limit_reached');
  if (error.type === 'restrict_by_app') return refused('quota');
  if (error.type === 'bundle_state') return refused('bundle_state', textOf(error.state));
  if (error.type === 'invalid_request') return refused('invalid_request', textOf(error.reason));
  if (error.type === 'bundle_unavailable') return refused(error.reason === 'packer_refused' ? 'packer_unavailable' : 'bundle_unavailable');
  // A start names no file it refuses: missing and unreadable alike
  if (error.status === 404 && error.entityType === 'attachment') return refused('file_unreadable');
  return null;
}

/**
 * Whether a start may be sent again: another start of the volume holds the claim, or the answer never came, which the
 * server answers with the same upload target. A server without the keys to pack refuses for good.
 */
const isStartRetryable = (error: unknown) => {
  if (isNetworkError(error)) return true;
  if (!(error instanceof ApiError) || error.type === 'bundle_unavailable') return false;
  return (error.type === 'bundle_state' && error.state === 'starting') || gatewayStatuses.has(error.status);
};

const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';

async function collect(
  definition: ExportDefinition,
  { includeFiles, includeDocuments }: { includeFiles: boolean; includeDocuments: boolean },
  signal: AbortSignal,
  onProgress?: (progress: ExportProgress) => void,
) {
  const source = definition.entries({
    includeFiles,
    includeDocuments,
    signal,
    onProgress: ({ entityType, rows }) => onProgress?.({ phase: 'reading', entityType, rows }),
  });
  const { entries, content } = await collectBundle(source);
  signal.throwIfAborted();
  return { entries, content: definition.subset ? { ...content, scope: { ...content.scope, subset: definition.subset } } : content };
}

async function saveInBrowser(
  volume: BundleVolume,
  target: ZipTarget,
  gaps: ExportGaps,
  signal: AbortSignal,
  onProgress?: (progress: ExportProgress) => void,
): Promise<ExportOutcome> {
  const total = volume.textEntries.length;
  try {
    const written = await zipToDisk(volume.textEntries, target, {
      signal,
      onProgress: ({ entries }) => onProgress?.({ phase: 'zipping', done: entries, total }),
    });
    return written ? { kind: 'saved', ...written, ...gaps } : { kind: 'not_saved' };
  } catch (error) {
    if (error instanceof ZipRefusedError) return { kind: 'refused', refusal: { source: 'zip', reason: error.reason, path: error.path } };
    throw error;
  }
}

async function startVolume(
  definition: ExportDefinition,
  bundleId: string,
  number: number,
  volume: BundleVolume,
  signal: AbortSignal,
): Promise<StartBundleVolumeResponse> {
  const { tenantId, organizationId } = definition.scope;
  const body = {
    volume: number,
    files: volume.fileEntries.map(({ attachmentId, path, variant = 'original' }) => ({ attachmentId, path, variant })),
    textCount: volume.textEntries.length,
    textBytes: volume.textEntries.reduce((sum, { text }) => sum + utf8Length(text), 0),
  };
  for (let attempt = 0; ; attempt++) {
    try {
      return await startBundleVolumeOf({ tenantId, organizationId, bundleId }, body, signal);
    } catch (error) {
      if (signal.aborted || !isStartRetryable(error) || attempt >= startRetryDelaysMs.length) throw error;
      await pause(startRetryDelaysMs[attempt], signal);
    }
  }
}

/**
 * Creates the bundle, then per volume, one after the other, starts it and uploads its text entries at once: the packer
 * drops a job whose uploads have not begun within about two minutes. The browser's part ends when the last upload is in.
 */
async function handOver(
  definition: ExportDefinition,
  volumes: BundleVolume[],
  gaps: ExportGaps,
  signal: AbortSignal,
  onProgress?: (progress: ExportProgress) => void,
): Promise<ExportOutcome> {
  const { tenantId, organizationId, entityType, id, name } = definition.scope;
  const context = { tenantId, organizationId };
  const bundleId = generateId();
  const body = {
    id: bundleId,
    name: definition.name,
    scope: { entityType, id, name },
    volumeCount: volumes.length,
    fileCount: volumes.reduce((sum, { fileEntries }) => sum + fileEntries.length, 0),
    totalBytes: volumes.reduce((sum, { bytes }) => sum + bytes, 0),
    stx: createStxForCreate(),
  };

  let bundle: Bundle;
  try {
    bundle = await createBundleOf(context, body);
  } catch (error) {
    const refusal = serverRefusalOf(error);
    if (refusal) return { kind: 'refused', refusal };
    // The server may have stored it before the answer was lost
    void discardBundle(context, bundleId).catch(() => undefined);
    throw error;
  }

  try {
    signal.throwIfAborted();
    for (const [index, volume] of volumes.entries()) {
      const number = index + 1;
      onProgress?.({ phase: 'starting', volume: number, volumes: volumes.length });
      const target = await startVolume(definition, bundle.id, number, volume, signal);
      bundle = target.bundle;

      const total = volume.textEntries.length;
      onProgress?.({ phase: 'uploading', volume: number, volumes: volumes.length, done: 0, total });
      await uploadVolumeTexts(target, volume.textEntries, {
        signal,
        onUploaded: (done) => onProgress?.({ phase: 'uploading', volume: number, volumes: volumes.length, done, total }),
      });
      // The packer holds them now: the memory goes before the next volume's text is read for upload
      volume.textEntries = [];
      volume.fileEntries = [];
    }
  } catch (error) {
    // No half-built export stays behind: its delete also cancels the packing jobs that run
    void discardBundle(context, bundle.id).catch(() => undefined);
    const refusal = signal.aborted ? null : serverRefusalOf(error);
    if (refusal) return { kind: 'refused', refusal };
    throw error;
  }
  return { kind: 'handed_over', bundle, ...gaps };
}

async function plan(
  definition: ExportDefinition,
  entries: BundleEntry[],
  content: BundleManifestContent,
  {
    includeFiles,
    target,
    signal,
    onProgress,
  }: { includeFiles: boolean; target: ZipTarget | null; signal: AbortSignal; onProgress?: (progress: ExportProgress) => void },
): Promise<ExportOutcome> {
  const gaps: ExportGaps = {
    filesLeftOut: content.filesLeftOut ?? 0,
    failedRows: content.sections.reduce((sum, { failedRows = 0 }) => sum + failedRows, 0),
  };
  const file = entries.find(isFileEntry);
  // Nothing is stored for an export asked without files, even when its source yields one
  if (!includeFiles && file) return { kind: 'refused', refusal: { source: 'zip', reason: 'file_entry', path: file.path } };

  const finished = finishBundle(entries, content, file ? bundleLimits : browserZipLimits);
  if ('refusal' in finished) return { kind: 'refused', refusal: { source: 'plan', reason: finished.refusal, path: finished.path } };

  if (!file) {
    // A late picker, after the reads: the click's activation has lapsed, and it may fall back to a download from memory
    const opened = target ?? (await openZipTarget(zipFileName(definition)));
    if (!opened) return { kind: 'not_saved' };
    return saveInBrowser(finished.volumes[0], opened, gaps, signal, onProgress);
  }

  // The volumes hold every entry now: each lets go of its own once its uploads are in
  entries.length = 0;
  return handOver(definition, finished.volumes, gaps, signal, onProgress);
}

/**
 * Runs an export: without file entries the browser zips the text and nothing reaches the server, with them the server packs a stored export.
 * @throws The signal's reason once it aborts, a `TextUploadError` or another failure, reported first; a stored export it made is deleted.
 */
export async function runExport(
  definition: ExportDefinition,
  { includeFiles: filesAsked, includeDocuments = true, signal = new AbortController().signal, onProgress }: RunExportOptions,
): Promise<ExportOutcome> {
  const includeFiles = filesAsked && includeDocuments;
  // First, in the click's own task: the save picker needs the user gesture
  const target = includeFiles ? null : await openZipTarget(zipFileName(definition));
  if (!includeFiles && !target) return { kind: 'not_saved' };

  let outcome: ExportOutcome;
  try {
    const { entries, content } = await collect(definition, { includeFiles, includeDocuments }, signal, onProgress);
    onProgress?.({ phase: 'planning' });
    outcome = await plan(definition, entries, content, { includeFiles, target, signal, onProgress });
  } catch (error) {
    await target?.abort().catch(() => undefined);
    if (!isAbort(error) && !signal.aborted) {
      console.error('[export] the export failed', error);
      if (!(error instanceof ApiError)) reportHandledError('export', error, { scopeType: definition.scope.entityType, includeFiles });
    }
    throw error;
  }
  if (outcome.kind === 'refused') await target?.abort().catch(() => undefined);
  return outcome;
}
