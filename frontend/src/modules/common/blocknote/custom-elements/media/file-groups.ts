// review:unreviewed

import type { MediaLook } from 'shared/documents/blocknote-schema-configs';
import { linkCardBlockType } from 'shared/documents/text-from-block';
import { isCardPlayer, isLinkCardUrl } from 'shared/documents/validate-block-media-urls';
import { textFormatOf } from '~/modules/common/blocknote/helpers/text-file';

/** What a file group reads of a top-level block. */
export interface GroupedBlock {
  id: string;
  type: string;
  props: Readonly<Record<string, unknown>>;
  hasChildren: boolean;
  /** True while its file uploads here or in another editor of the document; a static render has no uploads. */
  uploading?: boolean;
}

// The column counts the grid takes by its container's width (media-styles.css)
const tileColumnCounts = [2, 3, 4] as const;

type TileSpans = Readonly<Record<(typeof tileColumnCounts)[number], readonly number[]>>;

export interface FileGroup {
  /** The id of its first block. */
  id: string;
  blockIds: string[];
  /** The members that hold a file: a link holds none. */
  fileCount: number;
  /** Bytes of all its files; null when any file has no size. */
  size: number | null;
  /** Each member's span at each column count; null for a picture or video in the text, which keeps its natural shape. */
  spans: TileSpans | null;
}

/** A landscape video spans two columns; a page or a landscape picture may widen to close a gap. */
export type TileShape = 'landscapeVideo' | 'widens' | 'fixed';

// Rows a read-only render shows of a group; the last shown tile says how many more the group holds.
const visibleRows = 2;

/** A block's prop as a string, '' for any other value a stored document holds there. */
export const stringProp = (props: GroupedBlock['props'], name: string) => (typeof props[name] === 'string' ? props[name] : '');

const pixelProp = (props: GroupedBlock['props'], name: string) => {
  const value = props[name];
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
};

// Null for text files (their row shows a preview), audio (plays in place), uploads lost to a reload or undo, and a link card whose `url` is no link.
const lookOf = ({ type, props, hasChildren, uploading }: GroupedBlock): MediaLook | null => {
  if (type === linkCardBlockType)
    return hasChildren || !isLinkCardUrl(props.url) ? null : props.look === 'inline' && isCardPlayer(props) ? 'inline' : 'tile';
  const name = stringProp(props, 'name');
  if (hasChildren || !(stringProp(props, 'url') || (uploading && name))) return null;
  if (type === 'image' || type === 'video') return props.look === 'tile' ? 'tile' : 'inline';
  return type === 'file' && !textFormatOf(name, stringProp(props, 'mimeType')) ? 'tile' : null;
};

/** A member's shape from its stored pixel size: a video or picture whose size is unknown takes one tile. */
export const tileShapeOf = ({ type, props }: Pick<GroupedBlock, 'type' | 'props'>): TileShape => {
  const width = pixelProp(props, 'width');
  const height = pixelProp(props, 'height');
  const landscape = height > 0 && width > height;
  if (type === 'video') return landscape ? 'landscapeVideo' : 'fixed';
  if (type === 'image') return landscape ? 'widens' : 'fixed';
  return 'widens';
};

/** Fills an overflowing video's gap by widening the row's last `widens` member, else its last landscape video. */
const tileSpansAt = (shapes: readonly TileShape[], columns: number): number[] => {
  const spans: number[] = [];
  let row: number[] = [];
  let used = 0;
  for (const [index, shape] of shapes.entries()) {
    let span = shape === 'landscapeVideo' && columns >= 3 ? 2 : 1;
    if (used + span > columns) {
      const filler = row.findLast((member) => shapes[member] === 'widens') ?? row.findLast((member) => shapes[member] === 'landscapeVideo');
      if (filler === undefined) span = columns - used;
      else {
        spans[filler] += columns - used;
        row = [];
        used = 0;
      }
    }
    spans.push(span);
    row.push(index);
    used += span;
    if (used === columns) {
      row = [];
      used = 0;
    }
  }
  return spans;
};

/** Each member's span at 2, 3 and 4 columns, for the container query to pick from: a resize runs no script. */
export const tileSpans = (shapes: readonly TileShape[]): TileSpans => ({
  2: tileSpansAt(shapes, 2),
  3: tileSpansAt(shapes, 3),
  4: tileSpansAt(shapes, 4),
});

/** The row each member of `spans` sits on, and whether it fills its row: spans that close every gap pack in order. */
const rowsOf = (spans: readonly number[], columns: number) => {
  let row = 0;
  let used = 0;
  return spans.map((span) => {
    if (used + span > columns) {
      row += 1;
      used = 0;
    }
    used += span;
    return { row, endsRow: used === columns };
  });
};

/** Bytes; null unless a positive safe integer: one absurd client size would make the group total no number. */
export const sizeOf = (props: GroupedBlock['props']) => (Number.isSafeInteger(props.size) && Number(props.size) > 0 ? Number(props.size) : null);

// A lone tile is two columns wide.
const tileSpansOf = (members: readonly GroupedBlock[]): TileSpans =>
  members.length > 1 ? tileSpans(members.map(tileShapeOf)) : { 2: [2], 3: [2], 4: [2] };

const groupOf = (members: readonly GroupedBlock[], spans: TileSpans | null): FileGroup => {
  const files = members.filter(({ type }) => type !== linkCardBlockType);
  let size: number | null = 0;
  for (const file of files) {
    const bytes = sizeOf(file.props);
    size = size === null || bytes === null ? null : size + bytes;
  }
  return { id: members[0].id, blockIds: members.map(({ id }) => id), fileCount: files.length, size, spans };
};

/** Each group with the index of its first block in `blocks`: a run of tiles, links among them, or one picture or video in the text. */
export const placedFileGroups = (blocks: readonly GroupedBlock[]): { group: FileGroup; start: number }[] => {
  const placed: { group: FileGroup; start: number }[] = [];
  let start = 0;
  for (const [index, block] of [...blocks, null].entries()) {
    const look = block && lookOf(block);
    if (look === 'tile') continue;
    if (index > start) {
      const tiles = blocks.slice(start, index);
      placed.push({ group: groupOf(tiles, tileSpansOf(tiles)), start });
    }
    if (block && look) placed.push({ group: groupOf([block], null), start: index });
    start = index + 1;
  }
  return placed;
};

/** Consecutive top-level file blocks shown as tiles and each picture or video in the text, derived from the document: no group is stored. */
export const fileGroupsOf = (blocks: readonly GroupedBlock[]): FileGroup[] => placedFileGroups(blocks).map(({ group }) => group);

const sameSpans = (a: TileSpans | null, b: TileSpans | null) =>
  a === b || (!!a && !!b && tileColumnCounts.every((columns) => a[columns].join() === b[columns].join()));

export const sameFileGroups = (a: readonly FileGroup[], b: readonly FileGroup[]) =>
  a.length === b.length &&
  a.every(
    (group, index) =>
      group.id === b[index].id &&
      group.fileCount === b[index].fileCount &&
      group.size === b[index].size &&
      group.blockIds.join('\n') === b[index].blockIds.join('\n') &&
      sameSpans(group.spans, b[index].spans),
  );

/** Members hidden behind the "+N" tile at every column count: none is looked up or loaded until the viewer opens. */
export const hiddenFileGroupMembers = (groups: readonly FileGroup[]): ReadonlySet<string> =>
  new Set(
    groups.flatMap(({ blockIds, spans }) => {
      if (!spans) return [];
      const rows = tileColumnCounts.map((columns) => rowsOf(spans[columns], columns));
      return blockIds.filter((_, index) => rows.every((placed) => placed[index].row >= visibleRows));
    }),
  );

const groupAttributes = (group: FileGroup): Record<string, string>[] => {
  const { blockIds, spans } = group;
  if (!spans) return blockIds.map(() => ({ 'data-file-group': group.id, 'data-natural-shape': '' }));
  const attributes = blockIds.map((): Record<string, string> => ({ 'data-file-group': group.id }));
  for (const columns of tileColumnCounts) {
    const rows = rowsOf(spans[columns], columns);
    const shown = rows.filter(({ row }) => row < visibleRows).length;
    for (const [index, { row, endsRow }] of rows.entries()) {
      const member = attributes[index];
      member[`data-span-${columns}`] = String(spans[columns][index]);
      if (endsRow) member[`data-row-end-${columns}`] = '';
      if (row >= visibleRows) member[`data-file-group-hidden-${columns}`] = '';
      if (index === shown - 1 && rows.length > shown) member[`data-file-group-more-${columns}`] = `+${rows.length - shown}`;
    }
  }
  return attributes;
};

// Each reading of a document makes new groups: their members' attributes are laid out once per group
const attributesByGroup = new WeakMap<FileGroup, Record<string, string>[]>();

/** Attributes the grid's CSS lays out a member from, alike in the editor and the static render. */
export const fileGroupMemberAttributes = (group: FileGroup, index: number): Record<string, string> => {
  const known = attributesByGroup.get(group);
  if (known) return known[index];
  const attributes = groupAttributes(group);
  attributesByGroup.set(group, attributes);
  return attributes[index];
};

export const createFileGroupFooter = (document: Document, groupId: string) => {
  const footer = document.createElement('div');
  footer.className = 'bn-file-group-footer';
  footer.setAttribute('contenteditable', 'false');
  footer.setAttribute('data-file-group-footer', groupId);
  return footer;
};

/** Gives the groups in static HTML the classes of the editor's decorations, with an empty footer after each group of tiles. */
export const decorateFileGroups = (html: string, groups: readonly FileGroup[]): string => {
  if (groups.length === 0) return html;
  const template = document.createElement('template');
  template.innerHTML = html;
  const root = template.content.firstElementChild;
  if (!root) return html;
  const outers = new Map<string, Element>();
  for (const child of root.children) {
    const id = child.getAttribute('data-id');
    if (id !== null && !outers.has(id)) outers.set(id, child);
  }
  for (const group of groups) {
    for (const [index, id] of group.blockIds.entries()) {
      for (const [name, value] of Object.entries(fileGroupMemberAttributes(group, index))) outers.get(id)?.setAttribute(name, value);
    }
    if (group.spans) outers.get(group.blockIds[group.blockIds.length - 1])?.after(createFileGroupFooter(document, group.id));
  }
  return template.innerHTML;
};
