import { blockToNode, createExtension, type ExtensionOptions, nodeToBlock } from '@blocknote/core';
import { Fragment, type Node, Slice } from 'prosemirror-model';
import { type EditorState, Plugin, PluginKey } from 'prosemirror-state';
import { mediaBlockTypes } from 'shared/blocknote';
import { isRecord } from 'shared/utils/as-record';
import type { MediaRefContext } from 'shared/utils/media-ref';
import { maxFilesPerUpload } from 'shared/utils/upload-visibility';
import { isRefusedMediaBlock } from 'shared/utils/validate-block-media-urls';
import { attachmentAtAddress } from '~/modules/attachment/helpers/attachment-at-address';
import { flagUploading, isFlaggedUploading } from '~/modules/common/blocknote/custom-elements/media/media-uploads-extension';
import { type AttachmentMedia, insertFiles } from '~/modules/common/blocknote/custom-file-panel/file-insertion';
import { mediaAsLines, mediaLine, pictureTaker, type TakenPicture } from '~/modules/common/blocknote/helpers/pasted-media';
import type { InsertedBlocks } from '~/modules/common/blocknote/helpers/text-file';
import type { AnyBlockNoteEditor } from '~/modules/common/blocknote/types';

const pluginKey = new PluginKey('pasted-media');

// Both read per paste: a host's media changes between renders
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

// How deep a slice can stay open along one side of its content: a block made a line or left out changes it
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
        for (const block of convert([nodeToBlock(node, node)])) nodes.push(blockToNode(block, node.type.schema));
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

const writtenLine = (block: InsertedBlocks[number]): WrittenLine => {
  const parts: unknown[] = Array.isArray(block.content) ? block.content : [];
  const texts = (list: unknown[]): string =>
    list
      .map((part) => (isRecord(part) ? (typeof part.text === 'string' ? part.text : Array.isArray(part.content) ? texts(part.content) : '') : ''))
      .join('');
  const link = parts.find((part) => isRecord(part) && part.type === 'link');
  return { text: texts(parts), href: isRecord(link) && typeof link.href === 'string' ? link.href : undefined };
};

// The link paste rule links any part of a pasted line that reads as an address ("Image from example.com", `clip.mp4`): each
// line written here gets back the one link it was written with, or none, after the paste's transactions. Only over its own
// text: a second paste in the same task may join text to it.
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
    // The block's content starts past its own opening and its content node's
    const [from, to] = [pos + 2, pos + 2 + line.text.length];
    tr.removeMark(from, to, link);
    if (line.href) tr.addMark(from, to, link.create({ href: line.href }));
    return true;
  });
  return tr.docChanged ? tr : undefined;
};

interface BroughtPicture extends TakenPicture {
  // The block that holds the picture's place until its upload's own block takes it
  id: string;
  block: InsertedBlocks[number];
}

// One upload for the pictures of a paste: their blocks go in after the first place, then each moves to its own, which its upload fills in by id
const uploadAtPlaces = async (editor: AnyBlockNoteEditor, brought: BroughtPicture[], media: AttachmentMedia) => {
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
  // Its blocks, waiting for their files in order, or none where the document refused them (a guard near its limit)
  const uploads: string[] = [];
  for (let next = editor.getNextBlock(first.id); next && uploads.length < placed.length; next = editor.getNextBlock(next)) {
    if (!isFlaggedUploading(editor, next.id) || next.props.url || next.props.name !== placed[uploads.length].file.name) break;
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
  // A place whose line was refused too goes: a deletion always passes
  editor.removeBlocks(placed.map(({ id }) => id).filter((id) => editor.getBlock(id)));
};

/** Media of another site that comes into a document by a paste or a drop comes in as a line (`mediaAsLines`); a picture the paste holds as an upload at its place. */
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
            const take = pictureTaker(maxFilesPerUpload);
            const brought: BroughtPicture[] = [];
            const placeOf = (block: InsertedBlocks[number]) => {
              const picture = take(block);
              if (!picture) return undefined;
              const id = crypto.randomUUID();
              brought.push({ ...picture, id, block });
              return [{ id, type: 'image', props: { name: picture.name } }];
            };
            const record = (line: InsertedBlocks[number] & { id: string }) => written.set(line.id, writtenLine(line));
            const attachmentAt = (url: string) => attachmentAtAddress(url, ctx.organizationId);
            const converted = convertSlice(slice, ctx, (blocks) =>
              mediaAsLines(blocks, { ...ctx, bringIn: media && placeOf, written: record, attachmentAt }),
            );
            // After the paste's own transactions, which the record and the places are for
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
