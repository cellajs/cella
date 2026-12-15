// review:unreviewed

import { afterEach, describe, expect, it, vi } from 'vitest';
import { exportToCsv } from '~/modules/common/data-table/export-csv';

/** The downloaded CSV text, byte order mark included. */
async function csvText(columns: { key: string; name: string }[], rows: Record<string, unknown>[]) {
  let file: Blob | undefined;
  vi.stubGlobal('document', { createElement: () => ({ click: () => {} }) });
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    file = blob as Blob;
    return 'blob:export';
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  exportToCsv(columns, rows, 'export.csv');
  return file ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(await file.arrayBuffer()) : '';
}

describe('exportToCsv', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // tables.test.ts pins the cells `spreadsheetCsv` writes, the formula guard included
  it('writes one CSV after a byte order mark, a missing value as a dash', async () => {
    const columns = [
      { key: 'name', name: 'Name' },
      { key: 'message', name: 'Message' },
      { key: 'labels', name: 'Labels' },
    ];
    const rows = [
      { name: 'Plain', message: 'Say "hi"', labels: ['solo'] },
      { name: 'Smith, Jo', message: 'first line\nsecond line', labels: ['bug', 'ui'] },
      { name: 'Cy' },
    ];

    expect(await csvText(columns, rows)).toBe(
      ['\uFEFFName,Message,Labels', 'Plain,"Say ""hi""",solo', '"Smith, Jo","first line\nsecond line","bug, ui"', 'Cy,-,-'].join('\n'),
    );
  });
});
