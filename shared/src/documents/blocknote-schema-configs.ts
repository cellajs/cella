// review:unreviewed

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
    checked: { default: false },
  },
  content: 'inline' as const,
};

/** What a media block knows about its file, written when the file enters the document. */
const mediaPropSchema = {
  /** Attachment id of the file, empty without an attachment row; derivation and lifecycle code never parse URLs. */
  attachmentId: { default: '' },
  /** Pixel size of the source image, 0 when unknown: renderers reserve the box before the image loads. */
  width: { default: 0 },
  height: { default: 0 },
  /** Empty when unknown; a `contentType` prop would collide with the `data-content-type` attribute BlockNote sets. */
  mimeType: { default: '' },
  /** Byte size of the file, 0 when unknown. */
  size: { default: 0 },
  /** The first characters of a text file, shown where an image shows its preview; empty for any other file. */
  excerpt: { default: '' },
};

const withMediaProps = <C extends { propSchema: Record<string, unknown> }>(config: C) => ({
  ...config,
  propSchema: { ...config.propSchema, ...mediaPropSchema },
});

/** A picture or a video shows in the text at its own shape, or as a tile among the files beside it. */
export const mediaLooks = ['inline', 'tile'] as const;

export type MediaLook = (typeof mediaLooks)[number];

/** Set where the file enters: by the menu entry that added it, or by how many files came with it. */
const withLook = <C extends { propSchema: Record<string, unknown> }>(config: C) => ({
  ...config,
  propSchema: { ...config.propSchema, look: { default: mediaLooks[0], values: mediaLooks } },
});

/** Shared by every schema that round-trips a Y.Doc: their ProseMirror node specs must stay identical. */
export const mediaBlockConfigs = {
  audio: withMediaProps(createAudioBlockConfig({})),
  file: withMediaProps(createFileBlockConfig()),
  image: withLook(withMediaProps(createImageBlockConfig({}))),
  video: withLook(withMediaProps(createVideoBlockConfig({}))),
} satisfies Record<MediaBlockType, unknown>;

/** Block types the schemas add to or replace in BlockNote's defaults; a schema missing any of them fails to compile. */
export type CustomBlockType = MediaBlockType | 'checklistItem' | 'notify' | 'codeBlock' | 'linkCard';

/** From the page's `og:type`, as returned by the API. */
export const linkCardTypes = ['link', 'article', 'video'] as const;

/**
 * Link attachment rendered as a tile with metadata fetched by the API.
 * Writes and renders sanitize props via `safeLinkCardProps` (`image`/`icon` as asset URLs, `url` as http/https, `playerUrl` on the page's site).
 */
export const linkCardConfig = {
  type: 'linkCard' as const,
  propSchema: {
    /** Attachment id of the link's row. */
    attachmentId: { default: '' },
    url: { default: '' },
    title: { default: '' },
    description: { default: '' },
    /** The page's own name for its site, which any page can claim: the card shows the hostname of `url`. */
    publisher: { default: '' },
    type: { default: linkCardTypes[0], values: linkCardTypes },
    /** Asset URL of the preview image, empty without one. */
    image: { default: '' },
    /** Asset URL of the site's icon, empty without one. */
    icon: { default: '' },
    /** Pixel size of `image`, 0 when unknown. */
    width: { default: 0 },
    height: { default: 0 },
    /** When the API read the page, an ISO date. */
    fetchedAt: { default: '' },
    /** The video player the page declares on its own site (`isPlayerOfPage`), empty without one: a click loads it in a frame. */
    playerUrl: { default: '' },
    /** A card with a player may show in the text; any other card is a tile. */
    look: { default: 'tile', values: mediaLooks },
  },
  content: 'none' as const,
};

/** Presentation lives in the frontend: icons and titles in notify-block, colors in the blocknote styles.css. */
const notifyTypes = ['warning', 'error', 'info', 'success'] as const;

export type NotifyType = (typeof notifyTypes)[number];

export const notifyConfig = {
  type: 'notify' as const,
  propSchema: {
    textAlignment: defaultProps.textAlignment,
    textColor: defaultProps.textColor,
    type: { default: notifyTypes[0], values: notifyTypes },
  },
  content: 'inline' as const,
};

export const mentionConfig = {
  type: 'mention' as const,
  propSchema: { id: { default: 'Unknown' }, slug: { default: 'Unknown' }, name: { default: 'Unknown' } },
  content: 'none' as const,
};

/** Aliases also cover VS Code modes and file extensions: a pasted block stores its language as the matching key. */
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
