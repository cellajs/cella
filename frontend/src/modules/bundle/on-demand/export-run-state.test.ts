import type { Bundle } from 'sdk';
import { describe, expect, it } from 'vitest';
import { exportName, levelOptions, progressValue, runFailedState, runStateOf } from '~/modules/bundle/on-demand/export-run-state';

const gaps = { filesLeftOut: 2, failedRows: 1 };

// The dialog's one choice decides what a run writes and where it goes: only the files level stores anything on the server.
describe('the export levels', () => {
  it.each([
    ['data', { includeDocuments: false, includeFiles: false }],
    ['documents', { includeDocuments: true, includeFiles: false }],
    ['files', { includeDocuments: true, includeFiles: true }],
  ] as const)('%s runs with %j', (level, options) => {
    expect(levelOptions(level)).toEqual(options);
  });
});

// The field shows `.zip` beside the name: one the user types too must not end up twice in the file name.
describe('the zip name', () => {
  it.each([
    ['Roadmap.zip', 'Roadmap'],
    [' Roadmap.ZIP ', 'Roadmap'],
    ['Roadmap .zip.zip', 'Roadmap'],
    ['Roadmap.zipped', 'Roadmap.zipped'],
    ['.zip', ''],
  ])('%j exports as %j', (typed, name) => {
    expect(exportName(typed)).toBe(name);
  });
});

// Each way a run ends puts the dialog in one view: a refusal and a break return to the form, and a cancel returns to it quietly.
describe('the dialog after a run', () => {
  it('shows what a finished run left out, and follows a stored export by its id', () => {
    expect(runStateOf({ kind: 'saved', entries: 9, bytes: 100, ...gaps })).toEqual({ status: 'saved', ...gaps });
    // A test row: the state keeps the stored export's id alone
    const bundle = { id: 'b1' } as Bundle;
    expect(runStateOf({ kind: 'handed_over', bundle, ...gaps })).toEqual({ status: 'handed_over', bundleId: 'b1', ...gaps });
  });

  it('returns to the form with the refusal, with nothing after a closed save picker, and with a break unless the user stopped it', () => {
    const refusal = { source: 'plan', reason: 'too_many_text_entries' } as const;
    expect(runStateOf({ kind: 'refused', refusal })).toEqual({ status: 'idle', refusal });
    expect(runStateOf({ kind: 'not_saved' })).toEqual({ status: 'idle', refusal: undefined });
    expect(runFailedState(false)).toEqual({ status: 'idle', stopped: true });
    expect(runFailedState(true)).toEqual({ status: 'idle', stopped: false });
  });

  it('measures a run by what it zips or sends, and leaves a read or a plan unmeasured', () => {
    expect(progressValue({ phase: 'reading', entityType: 'attachment', rows: 40 })).toBeNull();
    expect(progressValue(null)).toBeNull();
    expect(progressValue({ phase: 'zipping', done: 64, total: 178 })).toBeCloseTo(35.96, 1);
    expect(progressValue({ phase: 'uploading', volume: 2, volumes: 3, done: 0, total: 0 })).toBe(0);
  });
});
