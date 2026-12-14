// review:unreviewed

import { blockToNode, createExtension, type ExtensionOptions, nodeToBlock } from '@blocknote/core';
import { Fragment, type Node, Slice } from 'prosemirror-model';
import { type EditorState, Plugin, PluginKey } from 'prosemirror-state';
import { appConfig } from 'shared';
import type { MediaRefContext } from 'shared/documents/media-ref';
import { mediaBlockTypes } from 'shared/documents/text-from-block';
import { isRefusedMediaBlock } from 'shared/documents/validate-block-media-urls';
import { isRecord } from 'shared/utils/as-record';
import { attachmentAtAddress } from '~/modules/attachment/helpers/attachment-at-address';
import { flagUploading, isFlaggedUploading } from '~/modules/common/blocknote/custom-elements/media/media-uploads-extension';
import { type AttachmentMedia, insertFiles } from '~/modules/common/blocknote/custom-file-panel/file-insertion';
import { mediaAsLines, mediaLine, pictureTaker, type TakenPicture } from '~/modules/common/blocknote/helpers/pasted-media';
import type { CustomBlock, CustomBlockNoteEditor, InsertedBlock, InsertedBlocks } from '~/modules/common/blocknote/types';

const pluginKey = new PluginKey('pasted-media');

interface PastedMediaExtensionOptions {
  getOrganizationId: () => string | undefined;
  getMedia: () => AttachmentMedia | undefined;
}

const holdsRefusedMedia = (node: Node, ctx: MediaRefContext) => {
  let found = false;
  node.descendants((child) => {
    if (mediaBlockTypes.has(child.type.name) && isRefusedMediaBlock({ type: child.type.name, props: child.attrs }, ctx)) found = true;
    return !found;
  });
  return found;
};

// How deep a slice can stay open on one side: converting or dropping a block changes the depth.
const openable = (content: Fragment, side: 'firstChild' | 'lastChild') => {
  let depth = 0;
  for (let node = content[side]; node && !node.isLeaf; node = node[side]) depth += 1;
  return depth;
};

const convertSlice = (slice: Slice, ctx: MediaRefContext, convert: (blocks: InsertedBlocks) => InsertedBlocks) => {
  const convertContent = (content: Fragment): Fragment | undefined => {
    let changed = false;
    const nodes: Node[] = [];
    content.forEach((node) => {
      if (node.type.isInGroup('bnBlock') && holdsRefusedMedia(node, ctx)) {
        changed = true;
        const refused: CustomBlock = nodeToBlock(node, node);
        for (const block of convert([refused])) nodes.push(blockToNode(block, node.type.schema));
        return;
      }
      const inner = node.isTextblock || node.isLeaf || node.type.isInGroup('bnBlock') ? undefined : convertContent(node.content);
      if (inner) changed = true;
      nodes.push(inner ? node.copy(inner) : node);
    });
    return changed ? Fragment.from(nodes) : undefined;
  };
  const content = convertContent(slice.content);
  if (!content) return slice;
  if (content.childCount === 0) return Slice.empty;
  return new Slice(content, Math.min(slice.openStart, openable(content, 'firstChild')), Math.min(slice.openEnd, openable(content, 'lastChild')));
};

interface WrittenLine {
  text: string;
  href?: string;
}

const writtenLine = (block: InsertedBlock): WrittenLine => {
  const parts: unknown[] = Array.isArray(block.content) ? block.content : [];
  const texts = (list: unknown[]): string =>
    list
      .map((part) => (isRecord(part) ? (typeof part.text === 'string' ? part.text : Array.isArray(part.content) ? texts(part.content) : '') : ''))
      .join('');
  const link = parts.find((part) => isRecord(part) && part.type === 'link');
  return { text: texts(parts), href: isRecord(link) && typeof link.href === 'string' ? link.href : undefined };
};

// The link paste rule links address-like text: each written line gets back its own link, over its own text only.
const keepWritten = (state: EditorState, written: ReadonlyMap<string, WrittenLine>) => {
  const link = state.schema.marks.link;
  const tr = state.tr;
  state.doc.descendants((node, pos) => {
    const content = node.firstChild;
    const line = written.get(node.attrs.id);
    if (!link || !line || !content?.isTextblock || content.textBetween(0, Math.min(line.text.length, content.content.size)) !== line.text)
      return true;
    let kept = true;
    content.nodesBetween(0, line.text.length, (child) => {
      const links = child.marks.filter((mark) => mark.type === link);
      if (child.isInline && (line.href ? links.length !== 1 || links[0].attrs.href !== line.href : links.length > 0)) kept = false;
    });
    if (kept) return true;
    // The text starts after the opening tokens of the block and of its content node.
    const [from, to] = [pos + 2, pos + 2 + line.text.length];
    tr.removeMark(from, to, link);
    if (line.href) tr.addMark(from, to, link.create({ href: line.href }));
    return true;
  });
  return tr.docChanged ? tr : undefined;
};

interface BroughtPicture extends TakenPicture {
  // The block holding the picture's place until the upload's block takes that place.
  id: string;
  block: InsertedBlock;
}

// One upload for a paste's pictures: their blocks go in after the first place, then each moves to its picture's place.
const uploadAtPlaces = async (editor: CustomBlockNoteEditor, brought: BroughtPicture[], media: AttachmentMedia) => {
  const read = await Promise.all(brought.map(({ file }) => file));
  flagUploading(
    editor,
    brought.map(({ id }) => id),
    false,
  );
  const placed: (BroughtPicture & { file: File })[] = [];
  for (const [index, picture] of brought.entries()) {
    const file = read[index];
    if (!editor.getBlock(picture.id)) continue;
    if (file) placed.push({ ...picture, file });
    else editor.replaceBlocks([picture.id], [mediaLine(picture.block)]);
  }
  const [first] = placed;
  if (!first) return;
  const fallbacks = new Map(placed.map((picture) => [picture.file, [mediaLine(picture.block)]]));
  void insertFiles(
    editor,
    placed.map(({ file }) => file),
    media,
    { at: { blockId: first.id, placement: 'after' }, fallback: (file) => fallbacks.get(file) },
  );
  // The upload's blocks, in order and waiting for their files; none when the document guard refused them.
  const uploads: string[] = [];
  for (let next = editor.getNextBlock(first.id); next && uploads.length < placed.length; next = editor.getNextBlock(next)) {
    const props: Record<string, unknown> = next.props;
    if (!isFlaggedUploading(editor, next.id) || props.url || props.name !== placed[uploads.length].file.name) break;
    uploads.push(next.id);
  }
  editor.transact(() => {
    for (const [index, picture] of placed.entries()) {
      const upload = uploads.length === placed.length && editor.getBlock(uploads[index]);
      if (!upload) editor.replaceBlocks([picture.id], [mediaLine(picture.block)]);
      else if (index > 0) {
        editor.removeBlocks([upload]);
        editor.insertBlocks([upload], picture.id, 'after');
      }
    }
  });
  // Removes a place whose line the guard also refused: a deletion always passes.
  editor.removeBlocks(placed.map(({ id }) => id).filter((id) => editor.getBlock(id)));
};

/** Pasted or dropped media of another site becomes a line; a pasted picture becomes an upload in its place. */
export const pastedMediaExtension = createExtension(({ editor, options }: ExtensionOptions<PastedMediaExtensionOptions>) => {
  const written = new Map<string, WrittenLine>();
  return {
    key: 'pastedMedia' as const,
    prosemirrorPlugins: [
      new Plugin({
        key: pluginKey,
        appendTransaction: (transactions, _oldState, state) =>
          written.size > 0 && transactions.some((tr) => tr.docChanged) ? keepWritten(state, written) : undefined,
        props: {
          transformPasted: (slice, view) => {
            // A block dragged within a document, or between editors, moves as it is
            if (view.dragging) return slice;
            const ctx = { organizationId: options.getOrganizationId() };
            const media = options.getMedia();
            const take = pictureTaker(appConfig.uploads.maxFilesPerUpload);
            const brought: BroughtPicture[] = [];
            const placeOf = (block: InsertedBlock): InsertedBlocks | undefined => {
              const picture = take(block);
              if (!picture) return undefined;
              const id = crypto.randomUUID();
              brought.push({ ...picture, id, block });
              return [{ id, type: 'image', props: { name: picture.name } }];
            };
            const record = (line: InsertedBlock & { id: string }) => written.set(line.id, writtenLine(line));
            const attachmentAt = (url: string) => attachmentAtAddress(url, ctx.organizationId);
            const converted = convertSlice(slice, ctx, (blocks) =>
              mediaAsLines(blocks, { ...ctx, bringIn: media && placeOf, written: record, attachmentAt }),
            );
            // After the paste's transactions: `written` and the places serve only those.
            queueMicrotask(() => {
              written.clear();
              if (media && brought.length > 0) void uploadAtPlaces(editor, brought, media);
            });
            if (!media || brought.length === 0) return converted;
            flagUploading(
              editor,
              brought.map(({ id }) => id),
              true,
            );
            return converted;
          },
        },
      }),
    ],
  };
});
