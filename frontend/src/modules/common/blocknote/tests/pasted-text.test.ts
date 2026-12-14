// review:unreviewed

// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { fromCsv, toCsv } from '~/modules/common/blocknote/helpers/csv';
import { classifyPaste, type PastedContent } from '~/modules/common/blocknote/helpers/pasted-text';

const clipboard = (data: Record<string, string>) => ({ types: Object.keys(data), getData: (type: string) => data[type] ?? '' });
const vscode = (mode: string, text: string) =>
  clipboard({ 'text/plain': text, 'text/html': `<div><span>${text}</span></div>`, 'vscode-editor-data': JSON.stringify({ version: 1, mode }) });

const typescript = [
  'export const countRenderedLines = (text: string, stopAfter: number): number => {',
  "  const lines = text.split('\\n');",
  '  let count = 0;',
  '',
  '  for (const line of lines) {',
  '    count += Math.max(1, Math.ceil(measure(line) / width));',
  '    if (count > stopAfter) break;',
  '  }',
  '  return count;',
  '};',
].join('\n');
const javascript = ["import fs from 'node:fs';", '', 'export function read(path) {', "  return fs.readFileSync(path, 'utf8');", '}'].join('\n');
const jsdoc = [
  '/**',
  ' * The lines text takes.',
  ' * - counts wrapped lines',
  ' */',
  'export const count = (text: string) => text.split("\\n").length;',
].join('\n');
const python = ['import os', '', 'def main():', '    path = os.getcwd()', '    print(path)'].join('\n');
const pythonHints = [
  'def build(config: Config, items: List) -> Report:',
  '    report = Report()',
  '    for item in items:',
  '        report.add(item)',
  '    return report',
].join('\n');
const pythonComments = ['# Settings', '# Read from the environment', 'DEBUG = os.getenv("DEBUG")', '# Paths', 'BASE = Path(__file__).parent'].join(
  '\n',
);
const shell = ['#!/usr/bin/env bash', 'set -euo pipefail', '', '# Install dependencies', 'pnpm install --frozen-lockfile'].join('\n');
const dockerfile = ['# syntax=docker/dockerfile:1', 'FROM node:22-alpine AS base', '# Install pnpm', 'RUN corepack enable', 'WORKDIR /app'].join(
  '\n',
);
const rust = [
  'use std::collections::HashMap;',
  '',
  'pub struct Item {',
  '    name: String,',
  '}',
  '',
  'fn main() {',
  '    let mut items: Vec<Item> = Vec::new();',
  '}',
].join('\n');
const go = ['package main', '', 'import "fmt"', '', 'func main() {', '\tfmt.Println("hi")', '}'].join('\n');
const yaml = ['services:', '  db:', '    image: postgres:16', '    ports:', '      - "5432:5432"'].join('\n');
const sql = ['SELECT t.id, t.name', 'FROM tasks t', 'WHERE t.deleted_at IS NULL', 'ORDER BY t.name;'].join('\n');
const html = ['<section class="card">', '  <h2>Title</h2>', '  <p>Body</p>', '</section>'].join('\n');
const json = JSON.stringify({ columns: 3, showAccepted: false, sort: ['status', 'order'] }, null, 2);
const jsonc = '{\n  // the board\'s defaults\n  "columns": 3,\n  "url": "https://example.com/a//b",\n  "showAccepted": false,\n}';
const minified = JSON.stringify({ items: Array.from({ length: 10 }, (_, i) => ({ id: i, title: `Task ${i}` })) });
const markdown = [
  '## Release notes 0.5.5',
  '',
  '- Faster first load on phones',
  '- Labels merge with one click',
  '',
  '| Area | Owner |',
  '| --- | --- |',
  '| Web | Ana |',
  '',
  'Run `pnpm check` before you push.',
].join('\n');
const fenced = ['Run this:', '', '```ts', 'const a = 1;', '```'].join('\n');
const prose = Array.from({ length: 12 }, (_, index) => `Line ${index + 1}: the quick brown fox jumps over the lazy dog, and keeps going.`).join('\n');
const wrappedProse = ['We should ship the import first, then', 'use the feedback for the export. If the', 'import fails for a type we skip it.'].join(
  '\n',
);
const proseSemicolons = ['Bring the following items;', 'a tent and a stove;', 'two days of food.'].join('\n');
const quotedEmail = ['Hi Ana,', '', '> Can we ship on Friday?', '> The import is ready.', '', 'Yes, Friday works.'].join('\n');
const htmlTable =
  '<meta charset="utf-8"><style>td{color:red}</style><table><thead><tr><th>Name</th><th>Owner</th></tr></thead><tbody><tr><td>Row 1</td><td>Ana<br>Mei</td></tr></tbody></table>';
const jetbrains = `<html><body><pre style="font-family:'JetBrains Mono'"><span style="color:#cf8e6d;">export const </span>limit = 40;\n<span>export const</span> max: number = 2;</pre></body></html>`;

interface Expected {
  type: PastedContent['type'];
  language?: string;
  text?: string;
  rows?: string[][];
}

// biome-ignore format: one case a line reads as a table
const cases: [string, ReturnType<typeof clipboard>, Expected][] = [
  ['blocks copied in the app', clipboard({ 'blocknote/html': '<p>a</p>', 'text/html': '<p>a</p>', 'text/plain': 'a' }), { type: 'internal' }],
  ['files alone', clipboard({ Files: '' }), { type: 'none' }],
  ['white space alone', clipboard({ 'text/plain': ' \n ' }), { type: 'none' }],
  ['VS Code TypeScript', vscode('typescript', typescript), { type: 'code', language: 'typescript' }],
  ['VS Code TSX', vscode('typescriptreact', '<Card />'), { type: 'code', language: 'typescript' }],
  ['VS Code JavaScript React', vscode('javascriptreact', 'x'), { type: 'code', language: 'javascript' }],
  ['VS Code Markdown', vscode('markdown', markdown), { type: 'markdown', text: markdown }],
  ['VS Code JSON', vscode('json', json), { type: 'code', language: 'json' }],
  ['VS Code JSON with comments', vscode('jsonc', jsonc), { type: 'code', language: 'jsonc' }],
  ['VS Code plain text', vscode('plaintext', 'notes'), { type: 'code', language: 'text' }],
  ['VS Code language without a grammar keeps its id', vscode('python', python), { type: 'code', language: 'python' }],
  ['VS Code shell script', vscode('shellscript', shell), { type: 'code', language: 'shellscript' }],
  ['VS Code data that is no JSON', clipboard({ 'text/plain': prose, 'vscode-editor-data': 'not json' }), { type: 'text' }],
  ['TypeScript as plain text', clipboard({ 'text/plain': typescript }), { type: 'code', language: 'typescript' }],
  ['TypeScript with Windows line ends', clipboard({ 'text/plain': typescript.replaceAll('\n', '\r\n') }), { type: 'code', language: 'typescript', text: typescript }],
  ['TypeScript under JSDoc', clipboard({ 'text/plain': jsdoc }), { type: 'code', language: 'typescript' }],
  ['JavaScript as plain text', clipboard({ 'text/plain': javascript }), { type: 'code', language: 'javascript' }],
  ['Python as plain text', clipboard({ 'text/plain': python }), { type: 'code', language: 'python' }],
  ['Python with capitalised type hints, no TypeScript', clipboard({ 'text/plain': pythonHints }), { type: 'code', language: 'python' }],
  ['Python mostly comments, no headings', clipboard({ 'text/plain': pythonComments }), { type: 'text' }],
  ['a shell script by its shebang', clipboard({ 'text/plain': shell }), { type: 'code', language: 'shellscript' }],
  ['a Dockerfile, its comments no headings', clipboard({ 'text/plain': dockerfile }), { type: 'code', language: 'dockerfile' }],
  ['Rust, no TypeScript', clipboard({ 'text/plain': rust }), { type: 'code', language: 'rust' }],
  ['Go', clipboard({ 'text/plain': go }), { type: 'code', language: 'go' }],
  ['YAML', clipboard({ 'text/plain': yaml }), { type: 'code', language: 'text' }],
  ['SQL', clipboard({ 'text/plain': sql }), { type: 'code', language: 'sql' }],
  ['HTML as plain text', clipboard({ 'text/plain': html }), { type: 'code', language: 'html' }],
  ['JSON', clipboard({ 'text/plain': json }), { type: 'code', language: 'json' }],
  ['short JSON on one line, a value in a sentence', clipboard({ 'text/plain': '{"a":1}' }), { type: 'text' }],
  ['a short array on one line', clipboard({ 'text/plain': '[1, 2]' }), { type: 'text' }],
  ['long minified JSON on one line', clipboard({ 'text/plain': minified }), { type: 'code', language: 'json' }],
  ['JSON beside formatted text', clipboard({ 'text/plain': json, 'text/html': `<pre>${json}</pre>` }), { type: 'code', language: 'json' }],
  ['JSON with comments and a trailing comma', clipboard({ 'text/plain': jsonc }), { type: 'code', language: 'jsonc' }],
  ['an empty object', clipboard({ 'text/plain': '{}' }), { type: 'text' }],
  ['a checkbox line', clipboard({ 'text/plain': '[x] buy milk' }), { type: 'text' }],
  ['braces that hold no JSON', clipboard({ 'text/plain': '{ not json }\n{ either }' }), { type: 'text' }],
  ['a table alone', clipboard({ 'text/html': htmlTable, 'text/plain': 'Name\tOwner\nRow 1\tAna Mei' }), { type: 'table', rows: [['Name', 'Owner'], ['Row 1', 'Ana\nMei']] }],
  ['a table inside text', clipboard({ 'text/html': `<p>Owners:</p>${htmlTable}`, 'text/plain': 'Owners:' }), { type: 'html' }],
  ['a table inside a table', clipboard({ 'text/html': '<table><tr><td><table><tr><td>a</td></tr></table></td></tr></table>' }), { type: 'html' }],
  ['code alone from a code editor (JetBrains)', clipboard({ 'text/html': jetbrains, 'text/plain': 'export const limit = 40;\nexport const max: number = 2;' }), { type: 'code', language: 'typescript', text: 'export const limit = 40;\nexport const max: number = 2;' }],
  ['formatted text', clipboard({ 'text/html': '<h2>Plan</h2><p>Some <b>bold</b> text</p>', 'text/plain': 'Plan\nSome bold text' }), { type: 'html', text: 'Plan\nSome bold text' }],
  ['Markdown by type', clipboard({ 'text/markdown': '# Title', 'text/plain': 'Title' }), { type: 'markdown', text: '# Title' }],
  ['Markdown as plain text', clipboard({ 'text/plain': markdown }), { type: 'markdown' }],
  ['Markdown with a fence', clipboard({ 'text/plain': fenced }), { type: 'markdown' }],
  ['a heading with a blank line after it', clipboard({ 'text/plain': '# Plan\n\nShip the import first.\nThen the export.' }), { type: 'markdown' }],
  ['a # line straight above text is no heading', clipboard({ 'text/plain': '# of items: 5\nweight: 2 kg' }), { type: 'text' }],
  ['a Markdown list', clipboard({ 'text/plain': 'Shopping:\n- milk\n- eggs' }), { type: 'markdown' }],
  ['one inline mark is no Markdown', clipboard({ 'text/plain': 'First **point**\nSecond point' }), { type: 'text' }],
  ['two inline marks', clipboard({ 'text/plain': 'First **point**\nRun `pnpm check`' }), { type: 'markdown' }],
  ['a quoted email stays text', clipboard({ 'text/plain': quotedEmail }), { type: 'text' }],
  ['prose', clipboard({ 'text/plain': prose }), { type: 'text', text: prose }],
  ['wrapped prose', clipboard({ 'text/plain': wrappedProse }), { type: 'text' }],
  ['prose lines ending in semicolons', clipboard({ 'text/plain': proseSemicolons }), { type: 'text' }],
  ['one line of code', clipboard({ 'text/plain': 'const a = 1;' }), { type: 'text' }],
  ['one line of Markdown', clipboard({ 'text/plain': '# Title' }), { type: 'text' }],
  ['a command', clipboard({ 'text/plain': 'pnpm check' }), { type: 'text' }],
  ['a link', clipboard({ 'text/plain': 'https://example.com/a?b=c&d=e' }), { type: 'text' }],
];

describe('classifyPaste', () => {
  it.each(cases)('%s', (_name, data, expected) => {
    expect(classifyPaste(data)).toMatchObject(expected);
  });
});

describe('a pasted table with merged cells, as its file and "Put in as table" hold it', () => {
  const tr = (...cells: string[]) => `<tr>${cells.join('')}</tr>`;
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['merged across and down (Excel)', tr('<td colspan="2">Q3</td>', '<td>Total</td>') + tr('<td rowspan="2">Web</td>', '<td>Ana</td>', '<td>12</td>') + tr('<td>Cy</td>', '<td>3</td>'), [['Q3', '', 'Total'], ['Web', 'Ana', '12'], ['', 'Cy', '3']]],
    ['the last rows, the last one starting a merge of 3 (Wikipedia)', tr('<td>2022</td>', '<td>Lyon</td>', '<td>3</td>') + tr('<td rowspan="3">2023</td>', '<td>Paris</td>', '<td>2</td>'), [['2022', 'Lyon', '3'], ['2023', 'Paris', '2']]],
    ['a row span of 0, to the end of its body', `<tbody>${tr('<td rowspan="0">A</td>', '<td>1</td>') + tr('<td>2</td>') + tr('<td>3</td>')}</tbody>`, [['A', '1'], ['', '2'], ['', '3']]],
    ['a header span stops at the end of the header', `<thead>${tr('<th rowspan="2">Name</th>', '<th>Owner</th>')}</thead><tbody>${tr('<td>Web</td>', '<td>Ana</td>')}</tbody>`, [['Name', 'Owner'], ['Web', 'Ana']]],
    ['a second head and foot, drawn where the markup puts them', `<thead>${tr('<th>Name</th>', '<th>N</th>')}</thead><tbody>${tr('<td>a</td>', '<td>1</td>')}</tbody><thead>${tr('<th>Group 2</th>', '<th>N</th>')}</thead><tfoot>${tr('<td>Sum</td>', '<td>3</td>')}</tfoot><tbody>${tr('<td>b</td>', '<td>2</td>')}</tbody><tfoot>${tr('<td>Note</td>', '<td>-</td>')}</tfoot>`, [['Name', 'N'], ['a', '1'], ['Group 2', 'N'], ['b', '2'], ['Note', '-'], ['Sum', '3']]],
    ['foot before head in the markup', `<tfoot>${tr('<td>Sum</td>', '<td>9</td>')}</tfoot><tbody>${tr('<td>a</td>', '<td>4</td>')}</tbody><thead>${tr('<th>Name</th>', '<th>N</th>')}</thead>`, [['Name', 'N'], ['a', '4'], ['Sum', '9']]],
    ['a title over 12 columns above rows of 3', tr('<th colspan="12">Report</th>') + tr('<td>a</td>', '<td>b</td>', '<td>c</td>'), [['Report', '', ''], ['a', 'b', 'c']]],
    ['spans written loosely: "", " 2", "-1", "2.5", "100%"', tr('<td colspan="">a</td>', '<td rowspan=" 2">b</td>', '<td colspan="-1">c</td>') + tr('<td colspan="2.5">d</td>', '<td colspan="100%">e</td>'), [['a', 'b', 'c'], ['d', '', 'e']]],
    ['a row no cell starts in', tr('<td rowspan="2">a</td>', '<td rowspan="2">b</td>') + tr() + tr('<td>c</td>', '<td>d</td>'), [['a', 'b'], ['c', 'd']]],
  ])('must put each cell in the row and column the browser shows it in: %s', (_name, rows, expected) => {
    const content = classifyPaste(clipboard({ 'text/html': `<table>${rows}</table>`, 'text/plain': 'x' }));
    expect(content).toMatchObject({ type: 'table', rows: expected });
    if (content.type === 'table') expect(fromCsv(toCsv(content.rows))).toEqual(expected);
  });
});

describe('classifyPaste on hostile clipboards', () => {
  // Each case took seconds before the scanner and the line rules were made linear
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['an unterminated string of escaped quotes, 40 KB', `{"${'\\"'.repeat(20_000)}}`],
    ['the same, 80 KB', `{"${'\\"'.repeat(40_000)}}`],
    ['a truncated double-encoded JSON log line, 104 KB', `{"payload":"${'{\\"id\\":1,\\"name\\":\\"x\\"},'.repeat(4000)}}`],
    ['a call followed by a long run of spaces', `a()${' '.repeat(50_000)}x\nb()${' '.repeat(50_000)}x`],
    ['unclosed links on one line', `${'[a](b '.repeat(30_000)}\nx`],
    ['a type annotation run', `${'A<'.repeat(40_000)}\nx`],
    ['a heading of hashes', `${'#'.repeat(100_000)} x\n\ny`],
    ['the longest lines the rules read, of equals signs', `${'='.repeat(300)}\n`.repeat(400)],
    ['the same, of unclosed bold and links', `${'**a*[b'.repeat(50)}\n`.repeat(400)],
  ])('must not block the page on %s', (_name, text) => {
    const start = performance.now();
    classifyPaste(clipboard({ 'text/plain': text }));
    expect(performance.now() - start).toBeLessThan(250);
  });
});
