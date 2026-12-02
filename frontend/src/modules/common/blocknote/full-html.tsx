import '@blocknote/shadcn/style.css';
import '~/modules/common/blocknote/styles.css';

import DOMPurify from 'dompurify';
import { type MouseEventHandler, type RefObject, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { attachmentIdOf } from 'shared/blocknote';
import type { MediaRefContext } from 'shared/utils/media-ref';
import { findMatchRanges } from 'shared/utils/text-match';
import { childNodes, isDocumentNode, isRefusedMediaBlock } from 'shared/utils/validate-block-media-urls';
import type { CarouselItemData } from '~/modules/attachment/attachments-carousel';
import { updateAttachmentDialog } from '~/modules/attachment/dialog/open-attachment-dialog';
import { getBlockPendingUpload, subscribePendingUploads } from '~/modules/attachment/helpers/pending-uploads';
import { type RefContext, resolveBlockNoteFileRef, resolvePreviewImageUrl } from '~/modules/attachment/helpers/resolve-url';
import { customSchema } from '~/modules/common/blocknote/blocknote-schema';
import { downloadGroupFiles, type GroupDownloadOptions } from '~/modules/common/blocknote/custom-elements/media/file-group-download';
import { renderWithFileGroups } from '~/modules/common/blocknote/custom-elements/media/file-group-extension';
import { FileGroupFooter } from '~/modules/common/blocknote/custom-elements/media/file-group-footer';
import {
  type FileGroup,
  fileGroupsOf,
  hiddenFileGroupMembers,
  markFileGroups,
  sameFileGroups,
} from '~/modules/common/blocknote/custom-elements/media/file-groups';
import { findClickedMediaBlockId, getHeadlessEditor, getParsedContent } from '~/modules/common/blocknote/helpers/blocknote-helpers';
import { openMediaCarousel } from '~/modules/common/blocknote/helpers/open-attachment';
import {
  isToggleStoredOpen,
  storeToggleOpen,
  subscribeToggleStates,
  toggleBlockId,
  toggleButtonSelector,
} from '~/modules/common/blocknote/helpers/toggle-state';
import { type CommonBlockNoteProps, type CustomBlock, isMediaBlock } from '~/modules/common/blocknote/types';
import { useMatchScope } from '~/modules/common/match-highlight/match-scope';
import { useMentionLinks } from '~/modules/user/use-mention-links';
import { cn } from '~/utils/cn';

// DOMPurify's default URI policy strips `blob:`, which this render needs for locally cached images; all other schemes keep the default.
const allowedUriRegexp = /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|blob):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;

// DOMPurify also drops `target` by default: links keep the serializer's `_blank` and open in a new tab, as the editor's do.
const sanitizeConfig = { ALLOWED_URI_REGEXP: allowedUriRegexp, ADD_ATTR: ['target'] };

/**
 * First-pass HTML (media refs unresolved) per organization and document. It lays out like the resolved pass (aspect-ratio
 * media boxes), so a cache hit paints the document at full height in the first commit, as row-measuring lists need.
 */
const firstPassHtmlCache = new Map<string, string>();
const firstPassCacheMax = 300;

/** Which media a document may show depends on its organization, so the cache keys on both. */
const firstPassKey = (document: string, organizationId?: string) => `${organizationId ?? ''}:${document}`;

const cacheFirstPass = (key: string, html: string) => {
  if (firstPassHtmlCache.size >= firstPassCacheMax) {
    const oldest = firstPassHtmlCache.keys().next().value;
    if (oldest !== undefined) firstPassHtmlCache.delete(oldest);
  }
  firstPassHtmlCache.set(key, html);
};

/** Whether the editor's schema has a block type: blocksToFullHTML throws on any other. Own keys only, never `toString`. */
const isSchemaBlockType = (type: string) => Object.hasOwn(customSchema.blockSchema, type);

/**
 * The blocks the static render shows, walked as the media validator walks them. A media block the validator
 * refuses renders nothing, in either pass, and neither does a node without a string type or with a type outside
 * the editor's schema: each is dropped and its nested blocks take its place. A list item that is no object is
 * skipped, and a document that is no list shows nothing.
 */
const renderableBlocks = (nodes: unknown, ctx: MediaRefContext): CustomBlock[] =>
  Array.isArray(nodes)
    ? nodes.flatMap((node) => {
        if (!isDocumentNode(node)) return [];
        const children = renderableBlocks(childNodes(node), ctx);
        if (typeof node.type !== 'string' || !isSchemaBlockType(node.type) || isRefusedMediaBlock(node, ctx)) return children;
        // A node of a schema type keeps its own shape; BlockNote reads it as the block it names.
        return [{ ...node, children } as CustomBlock];
      })
    : [];

const fileGroupsIn = (blocks: CustomBlock[]) =>
  fileGroupsOf(blocks.map((block) => ({ id: block.id, type: block.type, props: block.props, hasChildren: block.children.length > 0 })));

/**
 * A document's HTML, or null when BlockNote still cannot render it (an unknown inline node or style, content of the
 * wrong shape): that document shows nothing, and no other document fails with it.
 */
const toFullHtml = (blocks: CustomBlock[], groups: FileGroup[], previews: ReadonlyMap<string, string> = new Map()): string | null => {
  try {
    const editor = getHeadlessEditor();
    return markFileGroups(
      renderWithFileGroups(editor, groups, previews, () => editor.blocksToFullHTML(blocks)),
      groups,
    );
  } catch {
    return null;
  }
};

const resolveTilePreviews = async (blocks: CustomBlock[], groups: FileGroup[], ctx: RefContext): Promise<ReadonlyMap<string, string>> => {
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
};

/**
 * Computes a document's first-pass HTML into the cache ahead of render, so the component's first commit is synchronous; never
 * throws, so one document cannot stop a batch. It calls blocksToFullHTML (flushSync): never during React render or commit.
 */
export function precomputeDocumentHtml(document: string, organizationId?: string): void {
  const key = firstPassKey(document, organizationId);
  if (firstPassHtmlCache.has(key)) return;
  const parsed = getParsedContent(document);
  if (!parsed) return;
  const blocks = renderableBlocks(parsed, { organizationId });
  cacheFirstPass(key, toFullHtml(blocks, fileGroupsIn(blocks)) ?? '');
}

// A layout effect may not call blocksToFullHTML (flushSync), but its microtask still runs before the browser paints. One
// microtask computes every first pass a commit queued and applies them in one synchronous render, so the rows of a list
// paint at full height in the frame they mount.
const queuedFirstPasses: (() => (() => void) | undefined)[] = [];

const queueFirstPass = (compute: () => (() => void) | undefined) => {
  queuedFirstPasses.push(compute);
  if (queuedFirstPasses.length > 1) return;
  queueMicrotask(() => {
    const applies = queuedFirstPasses.splice(0).map((run) => run());
    flushSync(() => {
      for (const apply of applies) apply?.();
    });
  });
};

interface BlockNoteFullHtmlProps extends Pick<CommonBlockNoteProps, 'id' | 'className' | 'dense' | 'clickOpensPreview' | 'zipName' | 'documentKey'> {
  defaultValue: string;
  /** For a one-block summary: what follows it stays on its last line, and the surrounding block sets the line height */
  inline?: boolean;
  /** Needed to resolve private (id-referenced) inline media via presigned URLs. */
  tenantId?: string;
  organizationId?: string;
  /** Fires once per mount, when the document's HTML is first computed: for an empty document too. */
  onReady?: () => void;
}

const toggleChildrenSelector = '.bn-toggle-frame > .bn-toggle-slot > .bn-block-group';

/** Whether a toggle's children hold a match for the terms: closed, it would hide one. */
const hidesMatch = (button: Element, terms: string[]) => {
  if (!terms.length) return false;
  const children = button.parentElement?.querySelector(':scope > .bn-toggle-slot > .bn-block-group');
  return !!children && findMatchRanges(children.textContent ?? '', terms).length > 0;
};

/**
 * Shows each toggle of a static render open or closed: open when stored open, or when its children hold a match for the
 * terms that the reader has not closed (`dismissed`).
 */
const showToggles = (container: Element, { terms, dismissed }: { terms: string[]; dismissed: Set<string> }) => {
  for (const button of container.querySelectorAll(toggleButtonSelector)) {
    const blockId = toggleBlockId(button);
    if (!blockId) continue;
    const open = isToggleStoredOpen(blockId) || (!dismissed.has(blockId) && hidesMatch(button, terms));
    button.setAttribute('aria-expanded', String(open));
  }
};

/** The toggles around a target that show open for a match alone, stored closed. */
const openedByMatch = (target: Element): string[] => {
  const ids: string[] = [];
  for (let group = target.closest(toggleChildrenSelector); group; group = group.parentElement?.closest(toggleChildrenSelector) ?? null) {
    const button = group.parentElement?.parentElement?.querySelector(':scope > .bn-toggle-button');
    const blockId = button ? toggleBlockId(button) : undefined;
    if (button && blockId && button.getAttribute('aria-expanded') === 'true' && !isToggleStoredOpen(blockId)) ids.push(blockId);
  }
  return ids;
};

async function resolveMediaBlocks(
  blocks: CustomBlock[],
  context: RefContext,
  deferred: ReadonlySet<string>,
): Promise<{ resolved: CustomBlock[]; items: CarouselItemData[]; dropped: ReadonlySet<string> }> {
  const resolvedUrls = new Map<string, string>();
  const dropped = new Set<string>();

  async function walk(blocks: CustomBlock[]): Promise<CustomBlock[]> {
    const walked = await Promise.all(
      blocks.map(async (block): Promise<CustomBlock[]> => {
        let props = block.props;
        const children = block.children?.length ? await walk(block.children) : block.children;

        // renderableBlocks ran first: a media block here holds a props object.
        if (isMediaBlock(block) && block.props.url && !deferred.has(block.id)) {
          const resolvedUrl = await resolveBlockNoteFileRef(block.props.url, context);

          if (resolvedUrl) {
            props = { ...props, url: resolvedUrl };
            resolvedUrls.set(block.id, resolvedUrl);
          } else if (!getBlockPendingUpload(block.props)) {
            // A gone or denied file renders nothing, as a refused ref does; a pending one keeps its ref for the placeholder.
            dropped.add(block.id);
            return children;
          }
        }

        return [{ ...block, props, children } as CustomBlock];
      }),
    );
    return walked.flat();
  }

  const resolved = await walk(blocks);
  const items: CarouselItemData[] = [];
  // From the stored blocks, in the order `resolved` keeps: an item's original is the reference, never what it resolved to
  const collect = (blocks: CustomBlock[]) => {
    for (const block of blocks) {
      if (isMediaBlock(block) && block.props.url && (resolvedUrls.has(block.id) || deferred.has(block.id))) {
        const { url, attachmentId, name, mimeType } = block.props;
        items.push({
          id: block.id,
          url: resolvedUrls.get(block.id) ?? '',
          filename: name,
          contentType: mimeType || block.type,
          original: { url, attachmentId, context },
        });
      }
      collect(block.children);
    }
  };
  collect(blocks);
  return { resolved, items, dropped };
}

export function BlockNoteFullHtml({
  id,
  defaultValue,
  className,
  dense = false,
  inline = false,
  clickOpensPreview,
  tenantId,
  organizationId,
  zipName,
  documentKey,
  onReady,
}: BlockNoteFullHtmlProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  // `ready` once a first pass is computed, an empty one included: an empty document has nothing to wait for.
  const [renderState, setRenderState] = useState<RenderState>(() => {
    const cached = firstPassHtmlCache.get(firstPassKey(defaultValue, organizationId));
    return { html: cached ?? '', items: [], ready: cached !== undefined, groups: [] };
  });
  const footers = useFileGroupFooters(containerRef, renderState.html);
  const playing = usePlayingInPlace(containerRef, renderState.html);

  useMentionLinks(containerRef, renderState.html);

  // A one-block summary keeps its toggle as the HTML draws it.
  const hasToggles = !inline;
  const terms = useMatchScope();
  const termsKey = terms.join(' ');
  // Toggles the reader closed while the current terms held them open for a match.
  const dismissedRef = useRef({ termsKey, ids: new Set<string>() });

  const applyToggles = useEffectEvent(() => {
    if (!containerRef.current || !hasToggles) return;
    if (dismissedRef.current.termsKey !== termsKey) dismissedRef.current = { termsKey, ids: new Set() };
    showToggles(containerRef.current, { terms, dismissed: dismissedRef.current.ids });
  });
  // The HTML draws every toggle open: each takes its state before the browser paints the commit that set the HTML.
  useLayoutEffect(() => applyToggles(), [renderState.html, termsKey, hasToggles]);
  useEffect(() => subscribeToggleStates(() => applyToggles()), []);

  // Bumped when a pending upload's file arrives, so the resolved pass swaps its placeholder for the file.
  const [uploadsArrived, setUploadsArrived] = useState(0);
  useEffect(() => subscribePendingUploads(() => setUploadsArrived((count) => count + 1)), []);

  const fireReady = useEffectEvent(() => onReady?.());
  const readyFiredRef = useRef(false);
  useEffect(() => {
    if (!renderState.ready || readyFiredRef.current) return;
    readyFiredRef.current = true;
    fireReady();
  }, [renderState.ready]);

  // A re-run for the document already shown (an upload arrived, the tenant changed) keeps its HTML until the resolved pass replaces it
  const shownKeyRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    const cacheKey = firstPassKey(defaultValue, organizationId);
    const sameDocument = shownKeyRef.current === cacheKey;
    shownKeyRef.current = cacheKey;

    const parsed = getParsedContent(defaultValue);
    if (!parsed) {
      setRenderState({ html: '', items: [], ready: true, groups: [] });
      return;
    }
    const blocks = renderableBlocks(parsed, { organizationId });
    const groups = fileGroupsIn(blocks);

    let cancelled = false;

    const cached = firstPassHtmlCache.get(cacheKey);
    if (!sameDocument || !renderState.ready) {
      if (cached !== undefined) {
        // Covers defaultValue changes after mount; on first mount the initializer already painted it.
        setRenderState((prev) =>
          prev.html === cached && prev.ready && sameFileGroups(prev.groups, groups) ? prev : { html: cached, items: [], ready: true, groups },
        );
      } else {
        queueFirstPass(() => {
          if (cancelled) return;
          let html = firstPassHtmlCache.get(cacheKey);
          if (html === undefined) {
            html = toFullHtml(blocks, groups) ?? '';
            cacheFirstPass(cacheKey, html);
          }
          return () => setRenderState({ html, items: [], ready: true, groups });
        });
      }
    }

    async function resolveUrls(blocks: CustomBlock[]) {
      const context = { tenantId, organizationId };

      // Alongside the files: the tiles shown are known from the first pass
      let previews: ReadonlyMap<string, string> | undefined;
      const resolvingPreviews = resolveTilePreviews(blocks, groups, context).then((resolved) => {
        previews = resolved;
        return resolved;
      });
      const hidden = hiddenFileGroupMembers(groups);
      let pass = await resolveMediaBlocks(blocks, context, hidden);
      // A gone file among the shown tiles brings a hidden one into view: then every file resolves
      if (hidden.size > 0 && groups.some(({ blockIds }) => blockIds.some((blockId) => pass.dropped.has(blockId)))) {
        pass = await resolveMediaBlocks(blocks, context, new Set());
      }
      if (cancelled) return;
      // Regrouped: a gone file renders nothing, and its neighbours may then group differently.
      const { resolved, items } = pass;
      const resolvedGroups = fileGroupsIn(resolved);
      const shownPreviews = previews;
      setRenderState({ html: toFullHtml(resolved, resolvedGroups, shownPreviews) ?? '', items, ready: true, groups: resolvedGroups });

      // First pages and posters fill in as they arrive; with none, nothing renders again
      const arrived = await resolvingPreviews;
      if (cancelled || shownPreviews || arrived.size === 0) return;
      setRenderState({ html: toFullHtml(resolved, resolvedGroups, arrived) ?? '', items, ready: true, groups: resolvedGroups });
    }

    resolveUrls(blocks);
    return () => {
      cancelled = true;
    };
  }, [defaultValue, tenantId, organizationId, uploadsArrived]);

  const handleClick: MouseEventHandler = (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const play = target?.closest<HTMLElement>('[data-play-src]');
    if (play) {
      event.preventDefault();
      event.stopPropagation();
      return playing.start(play);
    }
    // A video playing in place takes its own clicks, and a card around the render takes none of them
    if (target?.closest('.bn-file-tile[data-view="playing"]')) return event.stopPropagation();
    if (target && hasToggles) {
      const button = target.closest(toggleButtonSelector);
      const blockId = button ? toggleBlockId(button) : undefined;
      if (button && blockId) {
        // The arrow only opens or closes its toggle: nothing around it (editing, a card, the preview) takes the click.
        event.stopPropagation();
        const open = button.getAttribute('aria-expanded') !== 'true';
        if (open) dismissedRef.current.ids.delete(blockId);
        else dismissedRef.current.ids.add(blockId);
        storeToggleOpen(blockId, open);
        return;
      }
      // Content a match revealed stays open once clicked into: an editor the click starts shows it at the same place.
      for (const openedId of openedByMatch(target)) storeToggleOpen(openedId, true);
    }

    const { items } = renderState;
    const resolved = items.filter(({ url }) => url);
    if (!clickOpensPreview || resolved.length === 0) return;

    const blockId = findClickedMediaBlockId(event.target);
    if (!blockId) return;

    event.preventDefault();
    // Opened at the click: a host may swap this render for an editor on the same click, or the page may close meanwhile
    const viewer = openMediaCarousel(resolved, blockId, containerRef);
    if (resolved.length === items.length) return;
    // The files behind a "+N" tile join the viewer once resolved; one that is gone has no slide
    const resolveDeferred = async (item: CarouselItemData) =>
      item.url || !item.original ? item : { ...item, url: await resolveBlockNoteFileRef(item.original.url, item.original.context).catch(() => '') };
    void Promise.all(items.map(resolveDeferred)).then((all) =>
      updateAttachmentDialog(
        viewer,
        all.filter(({ url }) => url),
      ),
    );
  };

  // A group's files as stored: their names and references, never the URLs a pass resolved them to.
  const downloadGroup = (group: FileGroup, run: Pick<GroupDownloadOptions, 'signal' | 'onProgress'>) => {
    const stored = renderableBlocks(getParsedContent(defaultValue) ?? [], { organizationId });
    const members = group.blockIds.flatMap((blockId) => stored.find((block) => block.id === blockId) ?? []);
    return downloadGroupFiles(members, { tenantId, organizationId }, { zipName, ...run });
  };

  // Not `.bn-editor`: BlockNote's side-menu plugin scans those nodes and expects editor-only children such as `.bn-block-group`.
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
        dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(renderState.html, sanitizeConfig) }}
      />
      {renderState.groups.map((group) => {
        const element = footers.get(group.id);
        return (
          element &&
          createPortal(<FileGroupFooter group={group} documentKey={documentKey} onDownload={(run) => downloadGroup(group, run)} />, element, group.id)
        );
      })}
    </div>
  );
}

// The tile's view while a video plays over it: the poster and its bar come back with it when the video ends.
const showPlaying = (tile: Element, video: HTMLVideoElement) => {
  video.dataset.view = tile.getAttribute('data-view') ?? '';
  tile.querySelector('.bn-file-tile-face')?.after(video);
  tile.setAttribute('data-view', 'playing');
};

/** Plays a lone video in place of its poster, as the editor's tile does. */
const playInPlace = (button: HTMLElement) => {
  const tile = button.closest('.bn-file-tile');
  const src = button.dataset.playSrc;
  if (!tile || !src) return null;
  const video = Object.assign(document.createElement('video'), {
    className: 'bn-file-tile-image',
    src,
    controls: true,
    autoplay: true,
    playsInline: true,
  });
  video.addEventListener(
    'ended',
    () => {
      video.closest('.bn-file-tile')?.setAttribute('data-view', video.dataset.view ?? '');
      video.remove();
    },
    { once: true },
  );
  showPlaying(tile, video);
  video.focus();
  return video;
};

interface PlayingVideo {
  video: HTMLVideoElement;
  /** Whether it held focus when the HTML last rendered: a render takes it out of the page, and focus with it. */
  focused: boolean;
}

/**
 * Starts lone videos in place, and keeps them playing when the HTML renders again (a late preview, an upload that
 * arrived): each moves into its new tile before the browser pauses a media element taken out of the page. One whose
 * file joined a group, or left the document, stops.
 */
function usePlayingInPlace(containerRef: RefObject<HTMLDivElement | null>, html: string) {
  const playingRef = useRef(new Map<string, PlayingVideo>());
  useLayoutEffect(() => {
    for (const [blockId, playing] of playingRef.current) {
      const { video } = playing;
      if (video.isConnected) continue;
      const tile = containerRef.current?.querySelector(`[data-id="${CSS.escape(blockId)}"] .bn-file-tile[data-own-shape]`);
      if (!tile || video.ended) {
        video.pause();
        playingRef.current.delete(blockId);
        continue;
      }
      showPlaying(tile, video);
      if (playing.focused) video.focus({ preventScroll: true });
    }
  }, [containerRef, html]);
  const start = (button: HTMLElement) => {
    const video = playInPlace(button);
    const blockId = button.closest('[data-id]')?.getAttribute('data-id');
    if (!video || !blockId) return;
    const playing = { video, focused: document.activeElement === video };
    video.addEventListener('focus', () => {
      playing.focused = true;
    });
    // A render blurs it too, before the effect above puts it back: only a blur that leaves it in the page is the person's
    video.addEventListener('blur', () =>
      queueMicrotask(() => {
        if (video.isConnected && document.activeElement !== video) playing.focused = false;
      }),
    );
    playingRef.current.set(blockId, playing);
  };
  return { start };
}

interface RenderState {
  html: string;
  /** What the viewer opens, in document order. */
  items: CarouselItemData[];
  ready: boolean;
  /** The file groups `html` holds, whose footers render into it. */
  groups: FileGroup[];
}

function useFileGroupFooters(containerRef: RefObject<HTMLDivElement | null>, html: string) {
  const [footers, setFooters] = useState<ReadonlyMap<string, Element>>(new Map());
  useLayoutEffect(() => {
    const found = new Map<string, Element>();
    for (const element of containerRef.current?.querySelectorAll('[data-file-group-footer]') ?? []) {
      found.set(element.getAttribute('data-file-group-footer') ?? '', element);
    }
    setFooters((current) => (current.size === 0 && found.size === 0 ? current : found));
  }, [containerRef, html]);
  return footers;
}
