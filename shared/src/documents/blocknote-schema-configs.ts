import {
  type CodeBlockOptions,
  createAudioBlockConfig,
  createFileBlockConfig,
  createImageBlockConfig,
  createVideoBlockConfig,
  defaultProps,
} from '@blocknote/core';
import { codeLanguages } from '../file-kind.ts';
import type { MediaBlockType } from './text-from-block.ts';

export const checklistItemConfig = {
  type: 'checklistItem' as const,
  propSchema: {
    textAlignment: defaultProps.textAlignment,
    textColor: defaultProps.textColor,
    checkboxId: { default: '' as string },
    checked: { default: false as boolean },
  },
  content: 'inline' as const,
};

/** What a media block knows about its file, written when the file enters the document. */
const mediaPropSchema = {
  /** The attachment entity the file was uploaded as, empty for a file without a row. Derivation and lifecycle code read it and never parse URLs. */
  attachmentId: { default: '' as string },
  /** Pixel size of the source image, 0 when unknown: renderers reserve the box before the image loads. */
  width: { default: 0 as number },
  height: { default: 0 as number },
  /**
   * MIME type of the file, empty when unknown. Never `contentType`: BlockNote writes each prop as a `data-` attribute
   * on the block's element, where `data-content-type` holds the block's own type.
   */
  mimeType: { default: '' as string },
  /** Byte size of the file, 0 when unknown. */
  size: { default: 0 as number },
  /** The first characters of a text file, shown where an image shows its preview; empty for any other file. */
  excerpt: { default: '' as string },
};

const withMediaProps = <C extends { propSchema: Record<string, unknown> }>(config: C) => ({
  ...config,
  propSchema: { ...config.propSchema, ...mediaPropSchema },
});

/**
 * The four file-carrying blocks. Every schema that round-trips a shared Y.Doc (the editor and the Yjs relay) builds
 * them from these configs, so their ProseMirror node specs stay identical.
 */
export const mediaBlockConfigs = {
  audio: withMediaProps(createAudioBlockConfig({})),
  file: withMediaProps(createFileBlockConfig()),
  image: withMediaProps(createImageBlockConfig({})),
  video: withMediaProps(createVideoBlockConfig({})),
} satisfies Record<MediaBlockType, unknown>;

/** The block types an app's schemas add to or replace in BlockNote's defaults: a schema that lacks one does not compile. */
export type CustomBlockType = MediaBlockType | 'checklistItem' | 'notify' | 'codeBlock' | 'linkCard';

/** From the page's `og:type`, as the API answers it. */
export const linkCardTypeValues = ['link', 'article', 'video'] as const;

/** `pending` until the API answers for the editor that made the card; `failed` when the link has no card. */
const linkCardFetchStatusValues = ['pending', 'ok', 'failed'] as const;

/**
 * A link shown as a card: what the API read of the page when it was pasted. Every write path checks its props against
 * `safeLinkCardProps` (validate-block-media-urls) and every render reads them through it: an `image` or `icon` only as
 * an asset URL, a link only as http(s).
 */
export const linkCardConfig = {
  type: 'linkCard' as const,
  propSchema: {
    url: { default: '' as string },
    title: { default: '' as string },
    description: { default: '' as string },
    /** The page's own name for its site, which any page can claim: the card shows the hostname of `url`. */
    publisher: { default: '' as string },
    type: { default: linkCardTypeValues[0], values: linkCardTypeValues },
    /** Asset URL of the preview image, empty without one. */
    image: { default: '' as string },
    /** Asset URL of the site's icon, empty without one. */
    icon: { default: '' as string },
    /** Pixel size of `image`, 0 when unknown. */
    width: { default: 0 as number },
    height: { default: 0 as number },
    fetchStatus: { default: linkCardFetchStatusValues[0], values: linkCardFetchStatusValues },
    /** When the API read the page, an ISO date; empty before it answered. */
    fetchedAt: { default: '' as string },
  },
  content: 'none' as const,
};

/** Presentation lives in the frontend: icons and titles in notify-block, colors in the blocknote styles.css. */
const notifyTypeValues = ['warning', 'error', 'info', 'success'] as const;

export type NotifyType = (typeof notifyTypeValues)[number];

export const notifyConfig = {
  type: 'notify' as const,
  propSchema: {
    textAlignment: defaultProps.textAlignment,
    textColor: defaultProps.textColor,
    type: { default: notifyTypeValues[0], values: notifyTypeValues },
  },
  content: 'inline' as const,
};

export const mentionConfig = {
  type: 'mention' as const,
  propSchema: { id: { default: 'Unknown' }, slug: { default: 'Unknown' }, name: { default: 'Unknown' } },
  content: 'none' as const,
};

/** Shared so the `language` attribute behaves identically everywhere. Aliases also name VS Code modes and file extensions, which a pasted block stores as their key. */
export const codeBlockConfig = {
  indentLineWithTab: true,
  defaultLanguage: 'text' as const,
  supportedLanguages: {
    text: { name: codeLanguages.text.name, aliases: ['text', 'txt', 'plain', 'plaintext'] },
    html: { name: codeLanguages.html.name, aliases: ['htm'] },
    javascript: { name: codeLanguages.javascript.name, aliases: ['javascript', 'js', 'jsx', 'mjs', 'cjs', 'javascriptreact'] },
    json: { name: codeLanguages.json.name, aliases: ['json'] },
    jsonc: { name: codeLanguages.jsonc.name, aliases: ['jsonc'] },
    markdown: { name: codeLanguages.markdown.name, aliases: ['markdown', 'md'] },
    typescript: { name: codeLanguages.typescript.name, aliases: ['typescript', 'ts', 'tsx', 'typescriptreact'] },
  },
} satisfies Partial<CodeBlockOptions>;
