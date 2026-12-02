import { describe, expect, it } from 'vitest';
import { csvTableWriter, tableDate } from './tables.ts';

const bom = String.fromCharCode(0xfeff);
const options = { signal: new AbortController().signal };

// A section hands its cells over as values: the CSV writer alone decides how each reads in a spreadsheet.
describe('csvTableWriter', () => {
  it('writes a CSV per table, after a byte order mark, each file naming the table it holds', async () => {
    const files = await csvTableWriter(
      [
        { name: 'tasks', entityType: 'task', columns: ['Title'], rows: [['One']] },
        { name: 'projects', entityType: 'project', columns: ['Name'], rows: [] },
      ],
      options,
    );
    expect(files).toEqual([
      { entry: { path: 'tasks.csv', text: `${bom}Title\nOne` }, tables: ['tasks'] },
      { entry: { path: 'projects.csv', text: `${bom}Name` }, tables: ['projects'] },
    ]);
  });

  it('writes each kind of cell as a spreadsheet reads it', async () => {
    const columns = ['Text', 'Number', 'Yes', 'No', 'Date', 'List', 'Empty', 'Missing'];
    const [file] = await csvTableWriter(
      [
        {
          name: 'cells',
          entityType: 'task',
          columns,
          rows: [
            ['plain', 12.5, true, false, new Date('2026-11-01T09:00:00.123+02:00'), ['a', 'b, c'], null, undefined],
            ['=SUM(A1)', -3, true, false, new Date('not a date'), ['=x', 'y'], '', '-'],
            ['-Infinity', Number.NaN, true, false, null, [], Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY],
          ],
        },
      ],
      options,
    );
    expect(file.entry.text.split('\n')).toEqual([
      `${bom}Text,Number,Yes,No,Date,List,Empty,Missing`,
      // A date's instant in UTC to the second; a list is one cell
      'plain,12.5,yes,no,2026-11-01 07:00:00,"a, b, c",,',
      // Text that starts like a formula opens as text, a number stays a number, and a date that is no date is an empty cell
      '\'=SUM(A1),-3,yes,no,,"\'=x, y",,-',
      // A number that is no finite number is an empty cell; the same text as a string keeps its guard
      "'-Infinity,,yes,no,,,,",
    ]);
  });
});

describe('tableDate', () => {
  it('reads a stored moment as a date, keeps text it cannot read, and leaves a missing one empty', () => {
    expect(tableDate('2026-11-03T10:15:30.000Z')).toEqual(new Date('2026-11-03T10:15:30.000Z'));
    expect(tableDate('yesterday')).toBe('yesterday');
    expect(tableDate(null)).toBeNull();
    expect(tableDate('')).toBeNull();
  });
});
