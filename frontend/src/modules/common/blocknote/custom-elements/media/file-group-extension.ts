import { createExtension, createStore } from '@blocknote/core';
import type { ComputeDropPositionContext } from '@blocknote/core/extensions';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type EditorState, Plugin, PluginKey, Selection } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import type { RefContext } from '~/modules/attachment/helpers/resolve-url';
import {
  createFileGroupFooter,
  type FileGroup,
  fileGroupMemberAttributes,
  type GroupedBlock,
  hiddenFileGroupMembers,
  placedFileGroups,
  sameFileGroups,
} from '~/modules/common/blocknote/custom-elements/media/file-groups';
import { mediaUploadsExtension } from '~/modules/common/blocknote/custom-elements/media/media-uploads-extension';
import type { AnyBlockNoteEditor } from '~/modules/common/blocknote/types';

/** A tile of a group, a lone document's tile, or a lone picture or video in its own shape. */
export type MemberLayout = 'tile' | 'lone' | 'ownShape';

interface FileGroupState {
  groups: readonly FileGroup[];
  members: ReadonlyMap<string, MemberLayout>;
  /** The members behind a "+N" tile where not every tile shows. */
  hidden: ReadonlySet<string>;
  /** True in an editable editor, where a hidden tile could still be selected. */
  showsAllTiles: boolean;
  /** Each group's footer element in a mounted editor, by group id. */
  footers: ReadonlyMap<string, HTMLElement>;
  /** Preview images by block id, for a render that cannot wait for them: the static render passes them in. */
  previews: ReadonlyMap<string, string>;
  /** Where the document's files live, for a file whose attachment row is not cached. */
  media: RefContext;
}

interface PluginState {
  groups: readonly FileGroup[];
  decorations: DecorationSet;
}

const pluginKey = new PluginKey<PluginState>('fileGroups');

const membersOf = (groups: readonly FileGroup[]): ReadonlyMap<string, MemberLayout> =>
  new Map(groups.flatMap(({ blockIds, spans }) => blockIds.map((id) => [id, spans ? (blockIds.length > 1 ? 'tile' : 'lone') : 'ownShape'])));

const topLevelBlocks = (doc: EditorState['doc'], uploading: (id: string) => boolean) => {
  const blocks: (GroupedBlock & { from: number; to: number })[] = [];
  doc.firstChild?.forEach((container, offset) => {
    const from = offset + 1;
    const content = container.firstChild;
    const id = String(container.attrs.id);
    blocks.push({
      id,
      type: content?.type.name ?? '',
      props: content?.attrs ?? {},
      hasChildren: container.childCount > 1,
      uploading: uploading(id),
      from,
      to: from + container.nodeSize,
    });
  });
  return blocks;
};

/** Lays out consecutive file blocks, a lone one included, as tiles without changing the document: node decorations mark the members, a widget after each group holds its footer. */
export const fileGroupExtension = createExtension(({ editor }) => {
  const store = createStore<FileGroupState>({
    groups: [],
    members: new Map(),
    hidden: new Set(),
    showsAllTiles: false,
    footers: new Map(),
    previews: new Map(),
    media: {},
  });
  const uploadsStore = () => editor.getExtension(mediaUploadsExtension)?.store;
  // The footer UI portals into one element per group. It lasts as long as the group, through edits elsewhere.
  const footers = new Map<string, HTMLElement>();

  const footerOf = (groupId: string) => {
    const existing = footers.get(groupId);
    if (existing) return existing;
    const footer = createFileGroupFooter(document, groupId);
    footers.set(groupId, footer);
    return footer;
  };

  const read = (doc: EditorState['doc'], previous: readonly FileGroup[]): PluginState => {
    const uploads = uploadsStore()?.state;
    const blocks = topLevelBlocks(doc, (id) => !!uploads && (uploads.uploading.has(id) || uploads.elsewhere.has(id)));
    const placed = placedFileGroups(blocks);
    const decorations = placed.flatMap(({ group, start }) => {
      const members = blocks.slice(start, start + group.blockIds.length);
      const end = members[members.length - 1].to;
      return [
        ...members.map(({ from, to }, index) => Decoration.node(from, to, fileGroupMemberAttributes(group, index))),
        Decoration.widget(end, () => footerOf(group.id), {
          key: `file-group-footer:${group.id}`,
          side: -1,
          ignoreSelection: true,
          // A block dropped on the footer lands after the group, where the drop cursor shows it.
          stopEvent: (event: Event) => !event.type.startsWith('drag') && event.type !== 'drop',
        }),
      ];
    });
    const groups = placed.map(({ group }) => group);
    return { groups: sameFileGroups(groups, previous) ? previous : groups, decorations: DecorationSet.create(doc, decorations) };
  };

  const publish = (groups: readonly FileGroup[]) => {
    if (groups === store.state.groups) return;
    const ids = new Set(groups.map(({ id }) => id));
    for (const id of footers.keys()) if (!ids.has(id)) footers.delete(id);
    store.setState((state) => ({
      ...state,
      groups,
      members: membersOf(groups),
      hidden: hiddenFileGroupMembers(groups),
      footers: new Map(groups.map(({ id }) => [id, footerOf(id)])),
    }));
  };

  return {
    key: 'fileGroup' as const,
    store,
    prosemirrorPlugins: [
      new Plugin<PluginState>({
        key: pluginKey,
        state: {
          init: (_config, state) => read(state.doc, []),
          apply: (tr, value) => (tr.docChanged || tr.getMeta(pluginKey) ? read(tr.doc, value.groups) : value),
        },
        props: { decorations: (state) => pluginKey.getState(state)?.decorations },
        // Only a mounted editor has a view: the headless one is filled by `renderWithFileGroups`.
        view: (view) => {
          publish(pluginKey.getState(view.state)?.groups ?? []);
          const unsubscribe = uploadsStore()?.subscribe(({ currentVal, prevVal }) => {
            const changed = currentVal.uploading !== prevVal.uploading || currentVal.elsewhere !== prevVal.elsewhere;
            if (changed && !view.isDestroyed) view.dispatch(view.state.tr.setMeta(pluginKey, true));
          });
          return { update: (updated) => publish(pluginKey.getState(updated.state)?.groups ?? []), destroy: () => unsubscribe?.() };
        },
      }),
    ],
  };
});

/** Shows the drop cursor in a grid as a bar beside a tile, where the default line would cross a row of tiles; the drop lands as it would without it. */
export const fileGroupDropPosition = ({ view, defaultPosition }: ComputeDropPositionContext): ComputeDropPositionContext['defaultPosition'] => {
  if (defaultPosition?.orientation !== 'block-horizontal') return defaultPosition;
  const $pos = view.state.doc.resolve(defaultPosition.pos);
  if ($pos.depth !== 1) return defaultPosition;
  const members = membersOf(pluginKey.getState(view.state)?.groups ?? []);
  const isTile = (node: ProseMirrorNode | null): node is ProseMirrorNode => {
    const layout = node && members.get(String(node.attrs.id));
    return layout === 'tile' || layout === 'lone';
  };
  const { nodeBefore, nodeAfter } = $pos;
  if (isTile(nodeAfter)) return { pos: defaultPosition.pos, orientation: 'block-vertical-left' };
  if (isTile(nodeBefore)) {
    return { pos: defaultPosition.pos - nodeBefore.nodeSize, orientation: 'block-vertical-right' };
  }
  return defaultPosition;
};

/** The group's blocks as one selection, which a drag from a handle carries whole; null when they are no longer at the top level. */
export const fileGroupSelection = (doc: ProseMirrorNode, { blockIds }: Pick<FileGroup, 'blockIds'>): Selection | null => {
  const [first, last] = [blockIds[0], blockIds[blockIds.length - 1]];
  let anchor: number | undefined;
  let head: number | undefined;
  doc.firstChild?.forEach((container, offset) => {
    const id = String(container.attrs.id);
    if (id === first) anchor = offset + 1;
    if (id === last) head = offset + 1 + container.nodeSize;
  });
  if (anchor === undefined || head === undefined) return null;
  // BlockNote's MultipleNodeSelection, which it registers under this id but does not export: its drag takes every node it spans
  return Selection.fromJSON(doc, { type: 'multiple-node', anchor, head });
};

/** Runs a synchronous static render of the headless `editor` with `groups` drawn as tiles; the store holds them only while it runs. */
export const renderWithFileGroups = <T>(
  editor: AnyBlockNoteEditor,
  groups: readonly FileGroup[],
  previews: ReadonlyMap<string, string>,
  render: () => T,
): T => {
  const store = editor.getExtension(fileGroupExtension)?.store;
  if (!store || groups.length === 0) return render();
  const previous = store.state;
  store.setState({ ...previous, groups, members: membersOf(groups), hidden: hiddenFileGroupMembers(groups), previews });
  try {
    return render();
  } finally {
    store.setState(previous);
  }
};
