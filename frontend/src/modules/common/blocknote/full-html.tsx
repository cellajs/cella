// review:unreviewed

import '@blocknote/shadcn/style.css';
import '~/modules/common/blocknote/styles.css';

import DOMPurify from 'dompurify';
import { type MouseEventHandler, type RefObject, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { MediaRefContext } from 'shared/documents/media-ref';
import { attachmentIdOf, mappedTableCells } from 'shared/documents/text-from-block';
import { childNodes, isRejectedMediaBlock } from 'shared/documents/validate-block-media-urls';
import { isRecord } from 'shared/utils/as-record';
import { getBlockPendingUpload, subscribePendingUploads } from '~/modules/attachment/helpers/pending-uploads';
import { type RefContext, resolveBlockNoteFileRef, resolvePreviewImageUrl } from '~/modules/attachment/helpers/resolve-url';
import { useCachedFileVersions } from '~/modules/attachment/query';
import { editorBlockNoteSchema } from '~/modules/common/blocknote/blocknote-schema';
import { downloadGroupFiles, type GroupDownloadOptions } from '~/modules/common/blocknote/custom-elements/media/file-group-download';
import { renderWithFileGroups } from '~/modules/common/blocknote/custom-elements/media/file-group-extension';
import { FileGroupFooter } from '~/modules/common/blocknote/custom-elements/media/file-group-footer';
import {
  decorateFileGroups,
  type FileGroup,
  fileGroupsOf,
  hiddenFileGroupMembers,
} from '~/modules/common/blocknote/custom-elements/media/file-groups';
import { useFittedPictures } from '~/modules/common/blocknote/custom-elements/media/fit-picture';
import { fileDefaults, type MediaBlockShape } from '~/modules/common/blocknote/custom-elements/media/media-props';
import { usePlayingInPlace } from '~/modules/common/blocknote/custom-elements/media/play-in-place';
import { TextFileRow } from '~/modules/common/blocknote/custom-elements/media/text-file-row';
import { findClickedMediaBlockId, getHeadlessEditor, getParsedContent } from '~/modules/common/blocknote/helpers/blocknote-helpers';
import { openMediaBlocks } from '~/modules/common/blocknote/helpers/open-attachment';
import { editorInnerBlocks } from '~/modules/common/blocknote/helpers/table-cells';
import { useStaticToggles } from '~/modules/common/blocknote/helpers/toggle-state';
import { type CustomBlock, type EditorProps, isMediaBlock } from '~/modules/common/blocknote/types';
import { useMentionLinks } from '~/modules/user/use-mention-links';
import { cn } from '~/utils/cn';

// DOMPurify's default URI policy strips `blob:`, which locally cached images need; other schemes keep the default.
const allowedUriRegexp = /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|blob):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;

// DOMPurify drops `target` by default: links keep the serializer's `_blank` and open in a new tab like the editor's.
const sanitizeConfig = { ALLOWED_URI_REGEXP: allowedUriRegexp, ADD_ATTR: ['target'] };

/** `blocksToFullHTML` throws on a type outside the schema; own keys only, which keeps out `toString`. */
const isSchemaBlockType = (type: string) => Object.hasOwn(editorBlockNoteSchema.blockSchema, type);

/** A rejected or unknown node renders nothing, in either pass; its nested blocks take its place. */
const renderableBlocks = (nodes: unknown, ctx: MediaRefContext): CustomBlock[] =>
  Array.isArray(nodes)
    ? nodes.flatMap((node) => {
        if (!isRecord(node)) return [];
        if (typeof node.type !== 'string' || !isSchemaBlockType(node.type) || isRejectedMediaBlock(node, ctx))
          return renderableBlocks(childNodes(node), ctx);
        // A table's cells keep their place, each holding those of its blocks that render
        const content = mappedTableCells(node.content, (blocks) => renderableBlocks(blocks, ctx));
        // A block may be stored without props, which every reader below takes as present
        const props = isRecord(node.props) ? node.props : {};
        // A node of a schema type keeps its natural shape; BlockNote reads it as the block it identifies.
        return [{ ...node, props, ...(content && { content }), children: renderableBlocks(node.children, ctx) } as CustomBlock];
      })
    : [];

const fileGroupsIn = (blocks: CustomBlock[]) =>
  fileGroupsOf(blocks.map((block) => ({ id: block.id, type: block.type, props: block.props, hasChildren: block.children.length > 0 })));

/** Which media a document may show depends on its organization: the cache keys on both. */
const firstPassKey = (document: string, organizationId?: string) => `${organizationId ?? ''}:${document}`;

const mediaAttachmentIds = (blocks: CustomBlock[]): string[] =>
  blocks.flatMap((block) => {
    const attachmentId = isMediaBlock(block) ? attachmentIdOf(block.props) : undefined;
    return [...(attachmentId ? [attachmentId] : []), ...mediaAttachmentIds(editorInnerBlocks(block))];
  });

// `blocksToFullHTML` renders through flushSync, which React rejects inside a render or a commit. A first pass is
// computed ahead of render (`precomputeDocumentHtml`) or in a microtask a layout effect queues, which runs before paint.

/** First-pass HTML lays out like the resolved pass: a cache hit paints at full height in the first commit. */
const firstPassHtmlCache = new Map<string, string>();
// Characters of key and HTML together, about 16 MB as UTF-16: a few large documents push out many small ones
const firstPassCacheMaxChars = 8_000_000;
let firstPassCacheChars = 0;

/** Caches a document's first-pass HTML ahead of render. */
export function precomputeDocumentHtml(document: string, organizationId?: string): void {
  if (firstPassHtmlCache.has(firstPassKey(document, organizationId))) return;
  const { key, blocks, groups } = storedDocument(document, organizationId);
  if (blocks.length) cacheFirstPass(key, toFullHtml(blocks, groups) ?? '');
}

interface StoredDocument {
  /** The document and the organization its media may come from. */
  key: string;
  /** None for an empty or unparsable document. */
  blocks: CustomBlock[];
  groups: FileGroup[];
  /** The attachments its media blocks name, at any depth. */
  attachmentIds: string[];
}

function storedDocument(document: string, organizationId?: string): StoredDocument {
  const blocks = renderableBlocks(getParsedContent(document), { organizationId });
  return { key: firstPassKey(document, organizationId), blocks, groups: fileGroupsIn(blocks), attachmentIds: mediaAttachmentIds(blocks) };
}

function cacheFirstPass(key: string, html: string) {
  firstPassHtmlCache.set(key, html);
  firstPassCacheChars += key.length + html.length;
  for (const [oldKey, oldHtml] of firstPassHtmlCache) {
    if (firstPassCacheChars <= firstPassCacheMaxChars) break;
    firstPassHtmlCache.delete(oldKey);
    firstPassCacheChars -= oldKey.length + oldHtml.length;
  }
}

/** Null when BlockNote cannot render the blocks: that document shows nothing, and no other document fails with it. */
function toFullHtml(blocks: CustomBlock[], groups: FileGroup[], previews: ReadonlyMap<string, string> = new Map()): string | null {
  try {
    const editor = getHeadlessEditor();
    return decorateFileGroups(
      renderWithFileGroups(editor, groups, previews, () => editor.blocksToFullHTML(blocks)),
      groups,
    );
  } catch {
    return null;
  }
}

const queuedFirstPasses: (() => (() => void) | undefined)[] = [];

interface RenderState {
  /** The document `html` shows; null before its first pass. */
  key: string | null;
  html: string;
  /** The file groups `html` holds, whose footers render into it. */
  groups: FileGroup[];
  /** Block id to the URL its media shows. */
  urls: ReadonlyMap<string, string>;
}

const noUrls: ReadonlyMap<string, string> = new Map();
const unrendered: RenderState = { key: null, html: '', groups: [], urls: noUrls };

interface BlockNoteFullHtmlProps extends Pick<EditorProps, 'id' | 'className' | 'dense' | 'files'> {
  defaultValue: string;
  /** For a one-block summary: what follows it stays on its last line, and the surrounding block sets the line height */
  inline?: boolean;
  /** Fires once per mount, when the document's HTML is first computed: for an empty document too. */
  onReady?: () => void;
}

export function BlockNoteFullHtml({ id, defaultValue, className, dense = false, inline = false, files, onReady }: BlockNoteFullHtmlProps) {
  const { organizationId, zipName, documentKey, opensPreview } = files ?? {};
  const containerRef = useRef<HTMLDivElement>(null);

  // Memoized for its identity, which the render effect depends on: parsed once per document
  const stored = useMemo(() => storedDocument(defaultValue, organizationId), [defaultValue, organizationId]);
  const { key, html, groups, urls } = useDocumentHtml(stored, { organizationId });
  const footers = useElementsByAttribute(containerRef, html, 'data-file-group-footer');
  const textFileBoxes = useElementsByAttribute(containerRef, html, 'data-text-file');
  const playing = usePlayingInPlace(containerRef, html);
  useFittedPictures(containerRef, html);
  const toggles = useStaticToggles(containerRef, html, !inline);

  useMentionLinks(containerRef, html);

  const ready = key !== null;
  const fireReady = useEffectEvent(() => onReady?.());
  const readyFiredRef = useRef(false);
  useEffect(() => {
    if (!ready || readyFiredRef.current) return;
    readyFiredRef.current = true;
    fireReady();
  }, [ready]);

  const handleClick: MouseEventHandler = (event) => {
    const { target } = event;
    if (!(target instanceof Element) || playing.onClick(event, target) || toggles.onClick(event, target)) return;
    if (!opensPreview || urls.size === 0) return;

    const blockId = findClickedMediaBlockId(target);
    if (!blockId) return;

    event.preventDefault();
    // Opened at the click: a host may swap this render for an editor on the same click, or the page may close meanwhile
    openPreviewAt(blockId);
  };

  const openPreviewAt = (blockId: string) =>
    void openMediaBlocks(stored.blocks, { organizationId }, { blockId, triggerRef: containerRef, shown: urls });

  // A group's files as stored: their names and references, never the URLs a pass resolved them to.
  const downloadGroup = (group: FileGroup, run: Pick<GroupDownloadOptions, 'signal' | 'onProgress'>) => {
    const members = group.blockIds.flatMap((blockId) => stored.blocks.find((block) => block.id === blockId) ?? []);
    return downloadGroupFiles(members, { organizationId }, { zipName, ...run });
  };

  // Not `.bn-editor`: BlockNote's side-menu plugin scans those nodes and expects editor-only children.
  return (
    <div
      id={id}
      ref={containerRef}
      role="presentation"
      className={cn('bn-container bn-shadcn', dense && 'bn-dense', inline && 'bn-inline', className)}
      onClick={handleClick}
    >
      <div
        // select-text opts this content back into text selection inside the focusable, click-to-expand Card.
        className="bn-static-editor bn-default-styles select-text"
        // biome-ignore lint/security/noDangerouslySetInnerHtml: input is sanitized via DOMPurify before render
        dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(html, sanitizeConfig) }}
      />
      {groups.map((group) => {
        const element = footers.get(group.id);
        return (
          element &&
          createPortal(<FileGroupFooter group={group} documentKey={documentKey} onDownload={(run) => downloadGroup(group, run)} />, element, group.id)
        );
      })}
      {/* An inline summary is its host's title: its file does not open */}
      {!inline &&
        [...textFileBoxes].map(([blockId, element]) => {
          const block = storedFile(stored.blocks, blockId);
          return (
            block &&
            createPortal(
              <TextFileRow
                block={block}
                files={{ organizationId }}
                documentKey={documentKey}
                onFullScreen={opensPreview ? () => openPreviewAt(blockId) : undefined}
              />,
              element,
              blockId,
            )
          );
        })}
    </div>
  );
}

/** The HTML of `stored`: its first pass, then its resolved pass, again when a pending upload's file arrives or a file is replaced. */
function useDocumentHtml(stored: StoredDocument, context: RefContext): RenderState {
  const { organizationId } = context;
  const [renderState, setRenderState] = useState<RenderState>(() => {
    const html = firstPassHtmlCache.get(stored.key);
    return html === undefined ? unrendered : { key: stored.key, html, groups: stored.groups, urls: noUrls };
  });

  // Bumped when a pending upload's file arrives: the resolved pass then swaps its placeholder for the file.
  const [uploadsArrived, setUploadsArrived] = useState(0);
  useEffect(() => subscribePendingUploads(() => setUploadsArrived((count) => count + 1)), []);
  const fileVersions = useCachedFileVersions(stored.attachmentIds);

  useLayoutEffect(() => {
    const { key, blocks, groups } = stored;
    if (!blocks.length) return;
    let cancelled = false;

    // A first pass never replaces HTML this document already shows: its resolved pass may be on screen.
    const showFirstPass = (html: string) => setRenderState((prev) => (prev.key === key ? prev : { key, html, groups, urls: noUrls }));
    const cached = firstPassHtmlCache.get(key);
    if (cached !== undefined) showFirstPass(cached);
    else
      queueFirstPass(() => {
        if (cancelled) return;
        let html = firstPassHtmlCache.get(key);
        if (html === undefined) {
          html = toFullHtml(blocks, groups) ?? '';
          cacheFirstPass(key, html);
        }
        return () => showFirstPass(html);
      });

    async function resolveUrls() {
      const context = { organizationId };

      // Alongside the files: the tiles shown are known from the first pass
      let previews: ReadonlyMap<string, string> | undefined;
      const resolvingPreviews = resolveTilePreviews(blocks, groups, context).then((resolved) => {
        previews = resolved;
        return resolved;
      });
      const hidden = hiddenFileGroupMembers(groups);
      let pass = await resolveMediaBlocks(blocks, context, hidden);
      // A gone file among the shown tiles brings a hidden tile into view: the second pass resolves every file
      if (hidden.size > 0 && groups.some(({ blockIds }) => blockIds.some((blockId) => pass.dropped.has(blockId)))) {
        pass = await resolveMediaBlocks(blocks, context, new Set());
      }
      if (cancelled) return;
      // Regrouped: a gone file renders nothing, and its neighbours may then group differently.
      const { resolved, resolvedUrls } = pass;
      const resolvedGroups = fileGroupsIn(resolved);
      const showResolved = (previews?: ReadonlyMap<string, string>) =>
        setRenderState({ key, html: toFullHtml(resolved, resolvedGroups, previews) ?? '', groups: resolvedGroups, urls: resolvedUrls });
      const shownPreviews = previews;
      showResolved(shownPreviews);

      // First pages and posters render once they arrive; without any, nothing renders again
      const arrived = await resolvingPreviews;
      if (cancelled || shownPreviews || arrived.size === 0) return;
      showResolved(arrived);
    }

    void resolveUrls();
    return () => {
      cancelled = true;
    };
  }, [stored, organizationId, uploadsArrived, fileVersions]);

  // An empty document is ready as it renders: it has nothing to wait for.
  return stored.blocks.length ? renderState : { ...unrendered, key: stored.key };
}

function queueFirstPass(compute: () => (() => void) | undefined) {
  queuedFirstPasses.push(compute);
  if (queuedFirstPasses.length > 1) return;
  queueMicrotask(() => {
    const applies = queuedFirstPasses.splice(0).map((run) => run());
    flushSync(() => {
      for (const apply of applies) apply?.();
    });
  });
}

async function resolveTilePreviews(blocks: CustomBlock[], groups: FileGroup[], ctx: RefContext): Promise<ReadonlyMap<string, string>> {
  const hidden = hiddenFileGroupMembers(groups);
  const shown = new Set(groups.flatMap(({ blockIds }) => blockIds).filter((id) => !hidden.has(id)));
  const previews = await Promise.all(
    blocks.map(async (block): Promise<[string, string] | null> => {
      if (!shown.has(block.id) || !isMediaBlock(block) || block.type === 'image') return null;
      const attachmentId = attachmentIdOf(block.props);
      const src = attachmentId ? await resolvePreviewImageUrl(attachmentId, ctx) : null;
      return src ? [block.id, src] : null;
    }),
  );
  return new Map(previews.filter((entry) => entry !== null));
}

async function resolveMediaBlocks(
  blocks: CustomBlock[],
  context: RefContext,
  deferred: ReadonlySet<string>,
): Promise<{ resolved: CustomBlock[]; resolvedUrls: ReadonlyMap<string, string>; dropped: ReadonlySet<string> }> {
  const resolvedUrls = new Map<string, string>();
  const dropped = new Set<string>();

  async function walk(blocks: CustomBlock[]): Promise<CustomBlock[]> {
    const walked = await Promise.all(
      blocks.map(async (block): Promise<CustomBlock[]> => {
        let props = block.props;
        const children = await walk(block.children);
        if (block.type === 'blockTable') {
          const rows = await Promise.all(
            block.content.rows.map(async (row) => ({
              ...row,
              cells: await Promise.all(row.cells.map(async (cell) => ({ ...cell, content: await walk(cell.content) }))),
            })),
          );
          return [{ ...block, content: { ...block.content, rows }, children }];
        }

        // renderableBlocks ran first: a media block here holds a props object.
        if (isMediaBlock(block) && block.props.url && !deferred.has(block.id)) {
          const resolvedUrl = await resolveBlockNoteFileRef(block.props.url, context).catch(() => '');

          if (resolvedUrl) {
            props = { ...props, url: resolvedUrl };
            resolvedUrls.set(block.id, resolvedUrl);
          } else if (!getBlockPendingUpload(block.props)) {
            // A gone or denied file renders nothing; a pending upload keeps its ref for the placeholder.
            dropped.add(block.id);
            return children;
          }
        }

        return [{ ...block, props, children } as CustomBlock];
      }),
    );
    return walked.flat();
  }

  return { resolved: await walk(blocks), resolvedUrls, dropped };
}

/** A file block as stored, at any depth: its props are another client's, and the render replaced its reference with a URL. */
function storedFile(blocks: CustomBlock[], blockId: string): MediaBlockShape | undefined {
  for (const block of blocks) {
    if (block.id === blockId && block.type === 'file') return { id: block.id, type: 'file', props: { ...fileDefaults, ...block.props } };
    const below = storedFile(block.children, blockId);
    if (below) return below;
  }
  return undefined;
}

/** The elements `html` drew with `attribute`, by its value: React draws a group's footer and a text file's row into them. */
function useElementsByAttribute(containerRef: RefObject<HTMLDivElement | null>, html: string, attribute: string) {
  const [elements, setElements] = useState<ReadonlyMap<string, Element>>(new Map());
  useLayoutEffect(() => {
    const found = new Map<string, Element>();
    for (const element of containerRef.current?.querySelectorAll(`[${attribute}]`) ?? []) found.set(element.getAttribute(attribute) ?? '', element);
    setElements((current) => (current.size === 0 && found.size === 0 ? current : found));
  }, [containerRef, html, attribute]);
  return elements;
}
