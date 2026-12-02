import i18n from 'i18next';
import { appConfig } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import { type MediaRefContext, mediaStorageOrigins } from 'shared/utils/media-ref';
import { otherHost } from 'shared/utils/url-origin';
import { isRefusedMediaBlock } from 'shared/utils/validate-block-media-urls';
import { fileBaseName } from '~/modules/common/blocknote/helpers/pasted-text';
import type { InsertedBlocks } from '~/modules/common/blocknote/helpers/text-file';

type InsertedBlock = InsertedBlocks[number];

/** Where pasted media goes: the document's organization decides which references are its own. */
export interface PastedMediaOptions extends MediaRefContext {
  /** Takes a picture whose bytes the paste holds and answers the blocks at its place, or undefined to write it as not copied. */
  bringIn?: (block: InsertedBlock) => InsertedBlocks | undefined;
  /** Hears each line written in a media block's place, by its id. */
  written?: (line: InsertedBlock & { id: string }) => void;
  /** The cached attachment of the document's organization an address shows, which the block then names. */
  attachmentAt?: (url: string) => string | undefined;
}

// As a parse gives them: a line written here reads back from Markdown as the same block. Its id lets a paste find it again.
const lineProps = { backgroundColor: 'default', textColor: 'default', textAlignment: 'left' };
const textOf = (text: string) => ({ type: 'text' as const, text, styles: {} });
const line = (content: Extract<InsertedBlock['content'], unknown[]>) => ({
  id: crypto.randomUUID(),
  type: 'paragraph',
  props: lineProps,
  content,
  children: [],
});

const fromHost = { image: 'c:image_from_host', video: 'c:video_from_host', audio: 'c:audio_from_host', file: 'c:file_from_host' } as const;

const propsOf = (block: InsertedBlock) => {
  const props = isRecord(block.props) ? block.props : {};
  const text = (key: string) => (typeof props[key] === 'string' ? props[key].trim() : '');
  return { url: text('url'), name: text('name'), caption: text('caption'), previewWidth: props.previewWidth };
};

const notCopied = (block: InsertedBlock, name: string) => {
  if (block.type === 'image') return name ? i18n.t('c:image_not_copied_named', { name }) : i18n.t('c:image_not_copied');
  return name ? i18n.t('c:file_not_copied_named', { name }) : i18n.t('c:file_not_copied');
};

/** The line a media block leaves where its file cannot come in: a link to its address on the web, named by it or else by its host, otherwise its name as not copied. */
export const mediaLine = (block: InsertedBlock) => {
  const { url, name } = propsOf(block);
  // The app's storage is no other site: its address carries a signature that any reader of the line could use
  const host = otherHost(url, mediaStorageOrigins());
  const type: keyof typeof fromHost = block.type === 'video' || block.type === 'audio' || block.type === 'image' ? block.type : 'file';
  if (!host) return line([textOf(notCopied(block, name))]);
  return line([{ type: 'link', href: url, content: [textOf(name || i18n.t(fromHost[type], { host }))] }]);
};

/** Blocks entering a document, each media block the media grammar refuses in them replaced by what `bringIn` answers, else by `mediaLine`. */
export const mediaAsLines = (blocks: InsertedBlocks, options: PastedMediaOptions): InsertedBlocks =>
  blocks.flatMap((block) => {
    const { bringIn, written, attachmentAt, ...ctx } = options;
    const children = mediaAsLines(block.children ?? [], options);
    if (!isRefusedMediaBlock(block, ctx)) return [{ ...block, children }];
    const { url, caption, previewWidth } = propsOf(block);
    const attachment = attachmentAt?.(url);
    if (attachment) return [{ ...block, props: { ...block.props, url: attachment, attachmentId: attachment }, children }];
    // An email's open tracker or a spacer: its address tells its sender who opened the mail
    if (previewWidth === 1) return children;
    const brought = /^(data|blob):/i.test(url) ? bringIn?.(block) : undefined;
    const lines = [...(brought ? [] : [mediaLine(block)]), ...(caption ? [line([textOf(caption)])] : [])];
    for (const made of lines) written?.(made);
    // Its nested blocks follow it a level up, as a file put in leaves them
    return [...(brought ?? []), ...lines, ...children];
  });

// Types a picture may come as, by the extension its file takes; any other is no picture to upload
const pictureExtensions: Record<string, string> = {
  'image/png': 'png',
  'image/x-png': 'png',
  'image/apng': 'png',
  'image/jpeg': 'jpg',
  'image/pjpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
  'image/tiff': 'tif',
  'image/heic': 'heic',
  'image/heif': 'heif',
};

// Smaller is a page's placeholder for a picture it loads later, which holds nothing of it
const minPictureBytes = 100;

const pictureFile = (blob: Blob | undefined, name: string): File | undefined => {
  const type = blob?.type.toLowerCase() ?? '';
  if (!blob || !Object.hasOwn(pictureExtensions, type) || blob.size <= minPictureBytes || blob.size > appConfig.uppy.defaultRestrictions.maxFileSize)
    return undefined;
  return new File([blob], `${name}.${pictureExtensions[type]}`, { type });
};

const dataBlob = (address: string): Blob | undefined => {
  const comma = address.indexOf(',');
  if (comma < 0) return undefined;
  const [type, ...parameters] = address.slice('data:'.length, comma).toLowerCase().split(';');
  const base64 = parameters.includes('base64');
  const data = base64 ? address.slice(comma + 1).replace(/\s+/g, '') : address.slice(comma + 1);
  const padding = base64 ? (/=*$/.exec(data)?.[0].length ?? 0) : 0;
  // Measured before decoding: a picture past what an upload takes is never decoded
  if (!type.startsWith('image/') || (base64 ? (data.length * 3) / 4 - padding : data.length) > appConfig.uppy.defaultRestrictions.maxFileSize)
    return undefined;
  try {
    if (!base64) return new Blob([decodeURIComponent(data)], { type });
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return new Blob([bytes], { type });
  } catch {
    return undefined;
  }
};

const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
};

// Another page's `blob:` address is not readable from this one
const readBlob = (url: string): Promise<Blob | undefined> =>
  originOf(url) === globalThis.location?.origin
    ? fetch(url)
        .then((response) => (response.ok ? response.blob() : undefined))
        .catch(() => undefined)
    : Promise.resolve(undefined);

const blobSources = /\bsrc\s*=\s*["']?\s*(blob:[^"'\s>]+)/gi;

/** The `blob:` pictures pasted HTML names, read; undefined at once where it names none. */
export const readPastedBlobs = (html: string): Promise<ReadonlyMap<string, Blob | undefined>> | undefined => {
  const addresses = [...new Set([...html.matchAll(blobSources)].map((match) => match[1]))];
  if (addresses.length === 0) return undefined;
  return Promise.all(addresses.map(async (address) => [address, await readBlob(address)] as const)).then((read) => new Map(read));
};

/** A picture of a paste whose bytes it holds: the base of its file's name, and the file, still to read where it is a `blob:` address. */
export interface TakenPicture {
  name: string;
  file: File | Promise<File | undefined>;
}

/** Takes at most `max` pictures of one paste whose bytes it holds, a `data:` one decoded, a `blob:` one read (`read` holds those read ahead). */
export const pictureTaker = (max: number, read?: ReadonlyMap<string, Blob | undefined>) => {
  let taken = 0;
  return (block: InsertedBlock): TakenPicture | undefined => {
    const { url, name: alt } = propsOf(block);
    if (taken >= max) return undefined;
    const name =
      fileBaseName(alt.replace(/\.(png|jpe?g|gif|webp|svg|bmp|ico|heic|heif|avif|tiff?)$/i, '')) ?? i18n.t('c:pasted_image', { number: taken + 1 });
    let file: TakenPicture['file'] | undefined;
    if (/^data:/i.test(url)) file = pictureFile(dataBlob(url), name);
    else if (/^blob:/i.test(url)) file = read ? pictureFile(read.get(url), name) : readBlob(url).then((blob) => pictureFile(blob, name));
    if (!file) return undefined;
    taken += 1;
    return { name, file };
  };
};
