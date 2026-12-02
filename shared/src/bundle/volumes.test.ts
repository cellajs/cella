import { describe, expect, it } from 'vitest';
import type { BundleEntry } from './entries.ts';
import type { BundleLimits } from './limits.ts';
import { planVolumes, type VolumePlan } from './volumes.ts';

const limits: BundleLimits = {
  filesPerVolume: 3,
  bytesPerVolume: 100,
  volumesPerBundle: 4,
  textEntriesPerVolume: 3,
  textBytesPerVolume: 50,
  browserZipEntries: 65_534,
  browserMemoryBytes: 1000,
};

const text = (path: string, bytes = 1): BundleEntry => ({ path, text: 'x'.repeat(bytes) });
const file = (path: string, bytes = 1): BundleEntry => ({ path, attachmentId: path, bytes });

/** Each volume's paths, sorted; a refusal as it is. */
const layout = (plan: VolumePlan) =>
  'volumes' in plan ? plan.volumes.map(({ textEntries, fileEntries }) => [...textEntries, ...fileEntries].map(({ path }) => path).sort()) : plan;

describe('planVolumes', () => {
  it.each<[string, BundleEntry[], ReturnType<typeof layout>]>([
    ['no entries, no volume', [], []],
    ['root text and a folder share volume 1', [file('files/a', 20), text('manifest.json', 10)], [['files/a', 'manifest.json']]],
    [
      'root text goes into volume 1 though listed last',
      [file('b/y', 60), file('a/x', 60), text('manifest.json', 30)],
      [['a/x', 'manifest.json'], ['b/y']],
    ],
    ['folders up to the file cap share a volume', [file('a/1'), file('a/2'), file('b/1')], [['a/1', 'a/2', 'b/1']]],
    [
      'a folder past the file cap starts a volume',
      [file('a/1'), file('a/2'), file('b/1'), file('b/2')],
      [
        ['a/1', 'a/2'],
        ['b/1', 'b/2'],
      ],
    ],
    ['folders up to the byte cap share a volume', [file('a/1', 50), file('b/1', 50)], [['a/1', 'b/1']]],
    ['a folder past the byte cap starts a volume', [file('a/1', 50), file('b/1', 51)], [['a/1'], ['b/1']]],
    [
      'text in a folder travels with its files',
      [text('notes/a.md', 30), file('notes/a.png', 60), file('files/b', 50)],
      [['files/b'], ['notes/a.md', 'notes/a.png']],
    ],
    ['root files come before the folders', [file('z/1', 60), file('top.bin', 50)], [['top.bin'], ['z/1']]],
    [
      'a folder goes into the first volume with room for it',
      [
        file('f1/x', 52),
        file('f2/x', 52),
        file('f3/x', 45),
        file('f4/x', 45),
        file('f5/x', 52),
        file('f6/x', 52),
        file('f7/x', 45),
        file('f8/x', 45),
      ],
      [
        ['f1/x', 'f3/x'],
        ['f2/x', 'f4/x'],
        ['f5/x', 'f7/x'],
        ['f6/x', 'f8/x'],
      ],
    ],
    [
      'a folder over the file cap splits in path order',
      [file('a/4'), file('a/1'), text('manifest.json'), file('a/3'), file('a/5'), file('a/2')],
      [
        ['a/1', 'a/2', 'a/3', 'manifest.json'],
        ['a/4', 'a/5'],
      ],
    ],
    [
      'a folder over the byte cap fills the open volumes first',
      [file('a/1', 50), file('b/1', 40), file('b/2', 40), file('b/3', 40)],
      [
        ['a/1', 'b/1'],
        ['b/2', 'b/3'],
      ],
    ],
    [
      'more volumes than the cap',
      [file('a/1', 60), file('b/1', 60), file('c/1', 60), file('d/1', 60), file('e/1', 60)],
      { refusal: 'too_many_volumes' },
    ],
    ['folders up to the text entry cap share a volume', [text('a/1.md'), text('a/2.md'), text('b/1.md')], [['a/1.md', 'a/2.md', 'b/1.md']]],
    [
      'a folder past the text entry cap starts a volume',
      [text('a/1.md'), text('a/2.md'), text('b/1.md'), text('b/2.md')],
      [
        ['a/1.md', 'a/2.md'],
        ['b/1.md', 'b/2.md'],
      ],
    ],
    [
      'a folder over the text entry cap splits in path order',
      [text('notes/3.md'), text('notes/0.md'), text('notes/2.md'), text('notes/1.md')],
      [['notes/0.md', 'notes/1.md', 'notes/2.md'], ['notes/3.md']],
    ],
    ['folders up to the text byte cap share a volume', [text('a/1.md', 25), text('b/1.md', 25)], [['a/1.md', 'b/1.md']]],
    ['a folder past the text byte cap starts a volume', [text('a/1.md', 25), text('b/1.md', 26)], [['a/1.md'], ['b/1.md']]],
    ['files beside text past its byte cap share a volume', [text('a/1.md', 50), file('b/1', 50)], [['a/1.md', 'b/1']]],
    ['more root text entries than a volume holds', [text('a.md'), text('b.md'), text('c.md'), text('d.md')], { refusal: 'too_many_text_entries' }],
    ['root text past the text byte cap', [text('a.md', 30), text('b.md', 30)], { refusal: 'text_too_large' }],
    ['one text past the text byte cap', [text('notes/long.md', 51)], { refusal: 'text_too_large', path: 'notes/long.md' }],
    ['one text larger than a volume', [text('notes/long.md', 101)], { refusal: 'text_too_large', path: 'notes/long.md' }],
    ['one file larger than a volume', [file('files/a', 10), file('files/big', 101)], { refusal: 'file_too_large', path: 'files/big' }],
    ['a negative size', [file('files/a', 10), file('files/b', -5)], { refusal: 'invalid_size', path: 'files/b' }],
    ['a size that is no number', [file('files/a', Number.NaN)], { refusal: 'invalid_size', path: 'files/a' }],
    ['an endless size', [file('files/a', Number.POSITIVE_INFINITY)], { refusal: 'invalid_size', path: 'files/a' }],
    ['a size in parts of a byte', [file('files/a', 0.5)], { refusal: 'invalid_size', path: 'files/a' }],
    ['one path twice in another letter case', [file('files/a.png'), file('files/A.png')], { refusal: 'duplicate_path', path: 'files/a.png' }],
  ])('%s', (_name, entries, expected) => {
    expect(layout(planVolumes(entries, limits))).toEqual(expected);
  });

  it('plans and refuses the same entries alike in any order, with each volume in path order', () => {
    const entries = [text('manifest.json', 5), file('b/2', 30), text('b/1.md', 30), file('a/1', 60), file('c/1', 10), file('c/2', 10)];
    const plan = planVolumes(entries, limits);
    expect(planVolumes([...entries].reverse(), limits)).toEqual(plan);
    expect('volumes' in plan && plan.volumes.map(({ bytes }) => bytes)).toEqual([85, 60]);

    const refused = [file('files/z', 101), file('files/a', 101), file('files/m', -1)];
    expect(planVolumes(refused, limits)).toEqual(planVolumes([...refused].reverse(), limits));
  });

  it('puts the given text into volume 1 wherever its folder is', () => {
    const plan = planVolumes([file('data/a', 90)], limits, [{ path: 'data/files.jsonl', text: 'x'.repeat(20) }]);
    expect(layout(plan)).toEqual([['data/files.jsonl'], ['data/a']]);
  });
});
