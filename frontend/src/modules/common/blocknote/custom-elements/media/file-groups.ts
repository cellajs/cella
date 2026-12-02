import { textFormatOf } from '~/modules/common/blocknote/helpers/text-file';

/** What a file group reads of a top-level block. */
export interface GroupedBlock {
  id: string;
  type: string;
  props: Readonly<Record<string, unknown>>;
  hasChildren: boolean;
  /** Whether its file uploads, in the editor reading it or another (the document's presence); a static render has no uploads. */
  uploading?: boolean;
}

// The column counts the grid takes by its container's width (media-styles.css)
const tileColumnCounts = [2, 3, 4] as const;

type TileSpans = Readonly<Record<(typeof tileColumnCounts)[number], readonly number[]>>;

export interface FileGroup {
  /** The id of its first block. */
  id: string;
  blockIds: string[];
  /** Bytes of all its files; null when one has no size. */
  size: number | null;
  /** Each member's span at each column count; null for a lone picture or video, which keeps its own shape. */
  spans: TileSpans | null;
}

/** How a member takes part in a row: a landscape video spans two columns, a page or a landscape picture may widen to close a gap. */
export type TileShape = 'landscapeVideo' | 'widens' | 'fixed';

// Rows a read-only render shows of a group: the last tile of them says how many more the group holds.
const visibleRows = 2;

/** A block's prop as a string, '' for any other value a stored document holds there. */
export const stringProp = (props: GroupedBlock['props'], name: string) => (typeof props[name] === 'string' ? props[name] : '');

const pixelProp = (props: GroupedBlock['props'], name: string) => {
  const value = props[name];
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
};

// A text file keeps its row for its preview and "Put in", audio plays in place, an upload lost to a reload or undo stays a row.
const joinsFileGroup = ({ type, props, hasChildren, uploading }: GroupedBlock) => {
  const name = stringProp(props, 'name');
  if (hasChildren || !(stringProp(props, 'url') || (uploading && name))) return false;
  if (type === 'image' || type === 'video') return true;
  return type === 'file' && !textFormatOf(name, stringProp(props, 'mimeType'));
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

/**
 * Each member's span at `columns`, in document order. A landscape video spans two columns from three up. Where it would
 * leave the last column of a row empty, the last page or landscape picture in that row widens, else a landscape video
 * in it stretches to the row's end, else the video takes the one column left.
 */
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

/** A block's file size in bytes; null without a positive whole number, as one absurd size in client input would make a total no number. */
export const sizeOf = (props: GroupedBlock['props']) => (Number.isSafeInteger(props.size) && Number(props.size) > 0 ? Number(props.size) : null);

const spansOf = (members: readonly GroupedBlock[]): TileSpans | null => {
  if (members.length > 1) return tileSpans(members.map(tileShapeOf));
  return members[0].type === 'file' ? { 2: [2], 3: [2], 4: [2] } : null;
};

const groupOf = (members: readonly GroupedBlock[]): FileGroup => {
  let size: number | null = 0;
  for (const member of members) {
    const bytes = sizeOf(member.props);
    size = size === null || bytes === null ? null : size + bytes;
  }
  return { id: members[0].id, blockIds: members.map(({ id }) => id), size, spans: spansOf(members) };
};

/** Each group with the index of its first block in `blocks`, for a reader that places its members by position. */
export const placedFileGroups = (blocks: readonly GroupedBlock[]): { group: FileGroup; start: number }[] => {
  const placed: { group: FileGroup; start: number }[] = [];
  let start = 0;
  for (const [index, block] of [...blocks, null].entries()) {
    if (block && joinsFileGroup(block)) continue;
    if (index > start) placed.push({ group: groupOf(blocks.slice(start, index)), start });
    start = index + 1;
  }
  return placed;
};

/** The runs of consecutive top-level file blocks, a lone file included, that show as tiles, read from the document: no group is stored. */
export const fileGroupsOf = (blocks: readonly GroupedBlock[]): FileGroup[] => placedFileGroups(blocks).map(({ group }) => group);

const sameSpans = (a: TileSpans | null, b: TileSpans | null) =>
  a === b || (!!a && !!b && tileColumnCounts.every((columns) => a[columns].join() === b[columns].join()));

/** Whether two readings of a document hold the same groups: the listeners of the second need not hear of it. */
export const sameFileGroups = (a: readonly FileGroup[], b: readonly FileGroup[]) =>
  a.length === b.length &&
  a.every(
    (group, index) =>
      group.id === b[index].id &&
      group.size === b[index].size &&
      group.blockIds.join('\n') === b[index].blockIds.join('\n') &&
      sameSpans(group.spans, b[index].spans),
  );

/** The members a read-only render hides behind its "+N" tile at every column count: nothing is looked up or loaded for them until the viewer opens. */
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
  if (!spans) return blockIds.map(() => ({ 'data-file-group': group.id, 'data-own-shape': '' }));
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

/**
 * The attributes the grid's CSS lays out a member's block from, alike in the editor and the static render: per column
 * count its span, whether it ends its row, and where only two rows show (a read-only render), whether it hides or says
 * how many more follow it.
 */
export const fileGroupMemberAttributes = (group: FileGroup, index: number): Record<string, string> => {
  const known = attributesByGroup.get(group);
  if (known) return known[index];
  const attributes = groupAttributes(group);
  attributesByGroup.set(group, attributes);
  return attributes[index];
};

/** The element a group's footer renders into, after its last block. */
export const createFileGroupFooter = (document: Document, groupId: string) => {
  const footer = document.createElement('div');
  footer.className = 'bn-file-group-footer';
  footer.setAttribute('contenteditable', 'false');
  footer.setAttribute('data-file-group-footer', groupId);
  return footer;
};

/** Marks the groups in static HTML as the editor's decorations do, with an empty footer after each for the footer UI to render into. */
export const markFileGroups = (html: string, groups: readonly FileGroup[]): string => {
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
    outers.get(group.blockIds[group.blockIds.length - 1])?.after(createFileGroupFooter(document, group.id));
  }
  return template.innerHTML;
};
