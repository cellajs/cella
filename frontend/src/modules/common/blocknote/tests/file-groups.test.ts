// review:unreviewed

import { formatBytes } from 'shared/utils/format-bytes';
import { describe, expect, it } from 'vitest';
import {
  fileGroupMemberAttributes,
  fileGroupsOf,
  type GroupedBlock,
  hiddenFileGroupMembers,
  type TileShape,
  tileShapeOf,
  tileSpans,
} from '~/modules/common/blocknote/custom-elements/media/file-groups';

const block = (id: string, type: string, props: Record<string, unknown> = {}, hasChildren = false, uploading = false): GroupedBlock => ({
  id,
  type,
  props,
  hasChildren,
  uploading,
});
// A picture and a video as tiles: `inText` gives one the look a stored block without `look` has.
const image = (id: string, width = 0, height = 0) =>
  block(id, 'image', { url: `${id}.png`, name: `${id}.png`, mimeType: 'image/png', size: 100, width, height, look: 'tile' });
const video = (id: string, width = 0, height = 0) =>
  block(id, 'video', { url: `${id}.mov`, name: `${id}.mov`, mimeType: 'video/quicktime', size: 100, width, height, look: 'tile' });
const inText = ({ props, ...member }: GroupedBlock): GroupedBlock => ({ ...member, props: { ...props, look: undefined } });
const file = (id: string, name: string, mimeType: string) => block(id, 'file', { url: name, name, mimeType, size: 100 });
const pdf = (id: string) => file(id, `${id}.pdf`, 'application/pdf');
const paragraph = (id: string) => block(id, 'paragraph');
const link = (id: string, url = `https://example.com/${id}`) => block(id, 'linkCard', { url, title: id });

// biome-ignore format: one case a line reads as a table
const cases: [string, GroupedBlock[], string[][]][] = [
  ['nothing', [], []],
  ['a lone image', [image('a')], [['a']]],
  ['lone files between paragraphs', [image('a'), paragraph('p'), pdf('b'), paragraph('q'), video('c')], [['a'], ['b'], ['c']]],
  ['two images', [image('a'), image('b')], [['a', 'b']]],
  ['a picture in the text between tiles', [image('a'), inText(image('b')), pdf('c'), image('d')], [['a'], ['b'], ['c', 'd']]],
  ['pictures and a video in the text', [inText(image('a')), inText(video('b')), inText(image('c'))], [['a'], ['b'], ['c']]],
  ['a run at the end', [paragraph('p'), image('a'), video('b'), pdf('c')], [['a', 'b', 'c']]],
  ['a run broken by a paragraph', [image('a'), image('b'), paragraph('p'), video('c'), pdf('d')], [['a', 'b'], ['c', 'd']]],
  ['a run broken by a text file', [image('a'), image('b'), file('t', 'notes.md', 'text/markdown'), pdf('c'), file('z', 'build.zip', 'application/zip')], [['a', 'b'], ['c', 'z']]],
  ['a text file named as one whatever its type', [image('a'), file('t', 'util.ts', 'video/mp2t'), image('b')], [['a'], ['b']]],
  ['a run broken by an audio block', [image('a'), block('m', 'audio', { url: 'm.mp3', name: 'm.mp3', mimeType: 'audio/mpeg' }), image('b')], [['a'], ['b']]],
  ['a block with nested blocks keeps its row', [image('a'), block('n', 'image', { url: 'n.png', name: 'n.png' }, true), image('b'), image('c')], [['a'], ['b', 'c']]],
  ['an empty block of the upload dialog keeps its row', [image('a'), block('e', 'file', { url: '', name: '' }), image('b')], [['a'], ['b']]],
  ['a file still uploading joins', [image('a'), block('u', 'file', { url: '', name: 'report.pdf', mimeType: 'application/pdf' }, false, true)], [['a', 'u']]],
  ['a file whose upload was lost keeps its row', [image('a'), block('u', 'file', { url: '', name: 'report.pdf', mimeType: 'application/pdf' }), image('b')], [['a'], ['b']]],
  ['an uploading block without a name keeps its row', [image('a'), block('u', 'file', { url: '', name: '' }, false, true), image('b')], [['a'], ['b']]],
  ['a link joins a run of tiles', [image('a'), link('l'), pdf('b'), paragraph('p'), link('m')], [['a', 'l', 'b'], ['m']]],
  ['a link card whose url is no link keeps its row', [image('a'), link('s', 'javascript:alert(1)'), image('b')], [['a'], ['b']]],
  ['other block types never join', [block('c', 'codeBlock'), block('t', 'table'), block('x', 'checklistItem')], []],
];

// P a page, L a landscape picture, V a landscape video, p a phone video or a portrait picture, which never widens.
const shapes: Record<string, TileShape> = { P: 'widens', L: 'widens', V: 'landscapeVideo', p: 'fixed' };
const spansOf = (members: string) => tileSpans(members.match(/\S/g)?.map((member) => shapes[member]) ?? []);

describe('file groups', () => {
  it.each(cases)('%s', (_name, blocks, groups) => {
    expect(fileGroupsOf(blocks).map(({ blockIds }) => blockIds)).toEqual(groups);
  });

  it('identifies a group by its first block and sums its sizes, unless one has none', () => {
    expect(fileGroupsOf([image('a'), pdf('b')])).toMatchObject([{ id: 'a', blockIds: ['a', 'b'], size: 200 }]);
    expect(fileGroupsOf([image('a'), block('u', 'file', { url: '', name: 'x.pdf' }, false, true)])[0].size).toBeNull();
    // A link holds no file: it counts no bytes, and a group of links alone has no file to download.
    expect(fileGroupsOf([image('a'), link('l')])).toMatchObject([{ fileCount: 1, size: 100 }]);
    expect(fileGroupsOf([link('l'), link('m')])).toMatchObject([{ fileCount: 0, size: 0 }]);
  });

  // biome-ignore format: one case a line reads as a table
  it.each([
    ['two sizes past what any file has', [1e308, 1e308], null],
    ['an infinite size', [Number.POSITIVE_INFINITY, 100], null],
    ['no number', [Number.NaN, 100], null],
    ['a fraction of a byte', [0.5, 100], null],
    ['a size as text', ['100', 100], null],
    ['a negative size', [-100, 100], null],
    ['the largest exact sizes', [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER], 2 * Number.MAX_SAFE_INTEGER],
  ])('totals %s as no size, or the sum', (_name, sizes, total) => {
    const blocks = sizes.map((size, index) => block(`s${index}`, 'image', { url: `s${index}.png`, name: `s${index}.png`, size, look: 'tile' }));
    expect(fileGroupsOf(blocks)[0].size).toBe(total);
  });

  // biome-ignore format: one case a line reads as a table
  it.each([
    [0, '0 B'], [1023, '1023 B'], [1536, '2 KB'], [1.5 * 1024 ** 3, '1.5 GB'], [1024 ** 5, '1 PB'], [2 * Number.MAX_SAFE_INTEGER, '16 PB'],
    [1024 ** 6, '1024 PB'], [Number.POSITIVE_INFINITY, '0 B'], [Number.NaN, '0 B'], [-1, '0 B'], [0.4, '0 B'],
  ])('writes a total of %s bytes as %s, never NaN or undefined', (bytes, text) => {
    expect(formatBytes(bytes)).toBe(text);
  });
});

describe('tile shapes', () => {
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['a landscape video', video('v', 1920, 1080), 'landscapeVideo'],
    ['a phone video', video('v', 1080, 1920), 'fixed'],
    ['a square video', video('v', 1080, 1080), 'fixed'],
    ['a video of unknown shape', video('v'), 'fixed'],
    ['a video whose stored size is no number', block('v', 'video', { url: 'v.mov', width: '1920', height: 1080 }), 'fixed'],
    ['a landscape picture', image('i', 1600, 900), 'widens'],
    ['a portrait picture', image('i', 900, 1600), 'fixed'],
    ['a picture of unknown shape', image('i'), 'fixed'],
    ['a document', pdf('d'), 'widens'],
  ])('reads %s', (_name, member, shape) => {
    expect(tileShapeOf(member)).toBe(shape);
  });
});

describe('tile spans', () => {
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['nothing', '', [], [], []],
    ['pages only', 'P P P P P', [1, 1, 1, 1, 1], [1, 1, 1, 1, 1], [1, 1, 1, 1, 1]],
    ['a page, then a video', 'P V', [1, 1], [1, 2], [1, 2]],
    ['two pages, then a video: the second widens at three', 'P P V', [1, 1, 1], [1, 2, 2], [1, 1, 2]],
    ['three pages, then a video: the third widens at four', 'P P P V', [1, 1, 1, 1], [1, 1, 1, 2], [1, 1, 2, 2]],
    ['the same group widens another page at each width', 'P V P P V', [1, 1, 1, 1, 1], [1, 2, 1, 2, 2], [1, 2, 1, 1, 2]],
    ['a page, a phone video, a video, two pages', 'P p V P P', [1, 1, 1, 1, 1], [2, 1, 2, 1, 1], [1, 1, 2, 1, 1]],
    ['a page, a phone video, a page, a video', 'P p P V', [1, 1, 1, 1], [1, 1, 1, 2], [1, 1, 2, 2]],
    ['a phone video never widens: the page before it does', 'P p V', [1, 1, 1], [2, 1, 2], [1, 1, 2]],
    ['nothing in the row can widen: the video takes one tile', 'p p V', [1, 1, 1], [1, 1, 1], [1, 1, 2]],
    ['a phone video, then a video', 'p V', [1, 1], [1, 2], [1, 2]],
    ['a landscape picture, then a video', 'L V', [1, 1], [1, 2], [1, 2]],
    ['a landscape picture widens to close a gap', 'L p V', [1, 1, 1], [2, 1, 2], [1, 1, 2]],
    ['two videos: the first stretches across the row at three', 'V V', [1, 1], [3, 2], [2, 2]],
    ['a phone video and two videos: the first stretches at four', 'p V V', [1, 1, 1], [1, 2, 2], [1, 3, 2]],
    ['a page, then two videos: the page widens at four', 'P V V', [1, 1, 1], [1, 2, 2], [2, 2, 2]],
    ['a video first leaves no gap', 'V P P P', [1, 1, 1, 1], [2, 1, 1, 1], [2, 1, 1, 1]],
    ['the last page of the row widens, not an earlier one', 'P P p V', [1, 1, 1, 1], [1, 1, 1, 2], [1, 2, 1, 2]],
    ['only the row with the gap widens', 'P P P P P V', [1, 1, 1, 1, 1, 1], [1, 1, 1, 1, 2, 2], [1, 1, 1, 1, 1, 2]],
  ])('%s', (_name, members, at2, at3, at4) => {
    expect(spansOf(members)).toEqual({ 2: at2, 3: at3, 4: at4 });
  });

  it('fills every row but the last at each column count', () => {
    const members = 'V P p V L V V p P V P';
    for (const [columns, spans] of Object.entries(spansOf(members))) {
      let used = 0;
      for (const span of spans) {
        expect(used + span).toBeLessThanOrEqual(Number(columns));
        used = (used + span) % Number(columns);
      }
    }
  });

  it('lays out a lone tile two tiles wide, and leaves a picture or video in the text its natural shape', () => {
    for (const [tile] of [fileGroupsOf([pdf('d')]), fileGroupsOf([image('d', 1170, 2532)])]) {
      expect(tile.spans).toEqual({ 2: [2], 3: [2], 4: [2] });
      expect(fileGroupMemberAttributes(tile, 0)).toEqual({
        'data-file-group': 'd',
        'data-span-2': '2',
        'data-row-end-2': '',
        'data-span-3': '2',
        'data-span-4': '2',
      });
    }
    for (const [member] of [fileGroupsOf([inText(image('i', 1170, 2532))]), fileGroupsOf([inText(video('v', 1920, 1080))])]) {
      expect(member.spans).toBeNull();
      expect(fileGroupMemberAttributes(member, 0)).toEqual({ 'data-file-group': member.id, 'data-natural-shape': '' });
    }
  });
});

describe('tile attributes', () => {
  const groupOf = (count: number) => fileGroupsOf(Array.from({ length: count }, (_, index) => image(`f${index}`)))[0];
  const attributesOf = (count: number) => Array.from({ length: count }, (_, index) => fileGroupMemberAttributes(groupOf(count), index));

  it('ends each row at each column count', () => {
    const ends = (columns: number) => attributesOf(9).flatMap((attributes, index) => (`data-row-end-${columns}` in attributes ? [index] : []));
    expect([ends(2), ends(3), ends(4)]).toEqual([
      [1, 3, 5, 7],
      [2, 5, 8],
      [3, 7],
    ]);
  });

  it('shows two rows where only they show, the last of them counting the rest, at each column count', () => {
    const attributes = attributesOf(9);
    const hidden = (columns: number) => attributes.flatMap((member, index) => (`data-file-group-hidden-${columns}` in member ? [index] : []));
    const more = (columns: number) => attributes.flatMap((member, index) => member[`data-file-group-more-${columns}`]?.concat(`@${index}`) ?? []);
    expect([hidden(2), hidden(3), hidden(4)]).toEqual([[4, 5, 6, 7, 8], [6, 7, 8], [8]]);
    expect([more(2), more(3), more(4)]).toEqual([['+5@3'], ['+3@5'], ['+1@7']]);
    // Nothing to count: two rows hold them all
    expect(attributesOf(8).some((member) => 'data-file-group-more-4' in member)).toBe(false);
  });

  it('loads nothing only for a member hidden at every column count', () => {
    expect([...hiddenFileGroupMembers([groupOf(9)])]).toEqual(['f8']);
    // Videos stretched across a row at three columns hide more there than at two or four
    const videos = fileGroupsOf(Array.from({ length: 5 }, (_, index) => video(`v${index}`, 1920, 1080)));
    expect(videos[0].spans?.[3]).toEqual([3, 3, 3, 3, 2]);
    expect([...hiddenFileGroupMembers(videos)]).toEqual(['v4']);
  });
});
