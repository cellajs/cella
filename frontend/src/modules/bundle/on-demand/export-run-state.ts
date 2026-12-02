import type { ExportGaps, ExportOutcome, ExportProgress, ExportRefusal } from '~/modules/bundle/types';

/** What an export includes, each level adding to the one before it. */
export const exportLevels = ['data', 'documents', 'files'] as const;

export type ExportLevel = (typeof exportLevels)[number];

/** The run options of a level: the files level stores the export on the server. */
export const levelOptions = (level: ExportLevel) => ({ includeDocuments: level !== 'data', includeFiles: level === 'files' });

/** The zip's name as typed, without a `.zip` of its own: the zip adds one. */
export const exportName = (typed: string) =>
  typed
    .trim()
    .replace(/(\.zip)+$/i, '')
    .trimEnd();

/** Where the dialog is: the form, with the refusal or break that sent it back there, a run, or how a run ended. */
export type RunState =
  | { status: 'idle'; refusal?: ExportRefusal; stopped?: boolean }
  | { status: 'running'; progress: ExportProgress | null }
  | ({ status: 'saved' } & ExportGaps)
  | ({ status: 'handed_over'; bundleId: string } & ExportGaps);

/** The state a finished run leaves the dialog in: a refusal returns to the form, a run the user closed the picker of too. */
export const runStateOf = (outcome: ExportOutcome): RunState => {
  if (outcome.kind === 'saved') return { status: 'saved', filesLeftOut: outcome.filesLeftOut, failedRows: outcome.failedRows };
  if (outcome.kind === 'handed_over')
    return { status: 'handed_over', bundleId: outcome.bundle.id, filesLeftOut: outcome.filesLeftOut, failedRows: outcome.failedRows };
  return { status: 'idle', refusal: outcome.kind === 'refused' ? outcome.refusal : undefined };
};

/** The state after a run that threw: stopped when the user did not abort it, the form as it was when they did. */
export const runFailedState = (aborted: boolean): RunState => ({ status: 'idle', stopped: !aborted });

/** How far a run is, in percent; null while it reads or plans, which no count measures. */
export const progressValue = (progress: ExportProgress | null) =>
  progress && (progress.phase === 'zipping' || progress.phase === 'uploading') ? (progress.done / Math.max(progress.total, 1)) * 100 : null;
