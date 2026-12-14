// review:unreviewed

import { type Block, BlockNoteEditor, type PartialBlock } from '@blocknote/core';
import { blocksToYXmlFragment, yDocToBlocks } from '@blocknote/core/yjs';
import { digest } from 'lib0/hash/sha256';
import * as Y from 'yjs';
import type { YjsDocKey } from '../../types.ts';
import { serverBlockNoteSchema } from './blocknote-server-schema.ts';
import { yjsFragmentName } from './yjs-protocol.ts';

const createSeedEditor = () => BlockNoteEditor.create({ schema: serverBlockNoteSchema, _headless: true });

let seedEditor: ReturnType<typeof createSeedEditor> | undefined;

/** One headless editor, built on first use: building the schema is expensive and conversions keep no state. */
const editor = () => {
  seedEditor ??= createSeedEditor();
  return seedEditor;
};

type SeedSchema = ReturnType<typeof createSeedEditor>['schema'];
export type SeedBlock = PartialBlock<SeedSchema['blockSchema'], SeedSchema['inlineContentSchema'], SeedSchema['styleSchema']>;
type FullBlock = Block<SeedSchema['blockSchema'], SeedSchema['inlineContentSchema'], SeedSchema['styleSchema']>;

/** Writes blocks into `fragment`. Cast: the converter types full blocks; it fills a partial block's defaults. */
export const partialBlocksToFragment = (blocksEditor: ReturnType<typeof createSeedEditor>, blocks: SeedBlock[], fragment: Y.XmlFragment) =>
  blocksToYXmlFragment(blocksEditor, blocks as FullBlock[], fragment);

/** `initialBlockId` is BlockNote's first-block id: a null write onto a document seeded from null changes nothing. */
const emptyDocument = (): SeedBlock[] => [{ id: 'initialBlockId', type: 'paragraph' }];

/**
 * A description's blocks, one paragraph for none: two first writes onto an empty fragment create two block groups.
 * @throws Error when the description is not a JSON array.
 */
export function parseDescription(description: string | null): SeedBlock[] {
  if (!description) return emptyDocument();
  const blocks: unknown = JSON.parse(description);
  if (!Array.isArray(blocks)) throw new Error('A description is a JSON array of blocks');
  return blocks.length === 0 ? emptyDocument() : blocks;
}

/** Bump when seeds are built differently: a new value changes every seed and generation. */
const seedFormat = 'yjs-seed-1';

function encodeSeed(blocks: SeedBlock[], clientID: number): Uint8Array {
  const doc = new Y.Doc();
  doc.clientID = clientID;
  try {
    doc.transact(() => partialBlocksToFragment(editor(), blocks, doc.getXmlFragment(yjsFragmentName)));
    return Y.encodeStateAsUpdate(doc);
  } finally {
    doc.destroy();
  }
}

/** A version 8 UUID of 16 hash bytes: the generation column and its schemas take a UUID. */
function uuidFromBytes(bytes: Uint8Array): string {
  const b = Uint8Array.from(bytes.subarray(0, 16));
  const view = new DataView(b.buffer);
  view.setUint8(6, (view.getUint8(6) & 0x0f) | 0x80);
  view.setUint8(8, (view.getUint8(8) & 0x3f) | 0x80);
  const hex = Array.from(b, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** A document's first state and the generation that names it. */
export interface YjsSeed {
  state: Uint8Array;
  generation: string;
}

/**
 * A document's seed, byte-identical on the server and an offline client: seeds of one generation merge as one history.
 * A description that converts differently, in another BlockNote or Yjs version too, gets another generation.
 * @throws Error when the description is not a blocks array or holds a block or inline type the server schema lacks.
 */
export function buildYjsSeed({ entityType, entityId }: Pick<YjsDocKey, 'entityType' | 'entityId'>, description: string | null): YjsSeed {
  const blocks = parseDescription(description);
  const content = encodeSeed(blocks, 0);
  const prefix = new TextEncoder().encode(`${seedFormat}:${entityType}:${entityId}:`);
  const input = new Uint8Array(prefix.length + content.length);
  input.set(prefix);
  input.set(content, prefix.length);
  const hash = digest(input);
  // Never 0: the content hash was taken under client id 0.
  const clientID = new DataView(hash.buffer, hash.byteOffset).getUint32(0) || 1;
  return { state: encodeSeed(blocks, clientID), generation: uuidFromBytes(hash.subarray(16)) };
}

/** A document's description in its stored form, blocks as JSON; throws when the document does not convert. */
export const descriptionOf = (doc: Y.Doc): string => JSON.stringify(yDocToBlocks(editor(), doc, yjsFragmentName));

const sameBlock = (a: unknown, b: unknown) => (a === undefined || b === undefined ? a === b : JSON.stringify(a) === JSON.stringify(b));
const sameBlocks = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((block, i) => sameBlock(block, b[i]));

/**
 * Merges each top-level block, children included, that `local` changed, added or removed since `base` into `server`.
 * @returns `server` itself when `local` changed nothing; null when `server` changed a block `local` changed too,
 * or changed anything while `local` reordered blocks.
 */
export function mergeBlocks<T extends { id?: string }>(base: T[], local: T[], server: T[]): T[] | null {
  if (sameBlocks(local, base)) return server;
  if (sameBlocks(server, base)) return local;

  const byId = (blocks: T[]) => new Map(blocks.map((block) => [block.id, block]));
  const baseById = byId(base);
  const localById = byId(local);
  const serverById = byId(server);
  const sharedOrder = (blocks: T[], other: Map<string | undefined, T>) => blocks.flatMap(({ id }) => (other.has(id) ? [id] : []));
  if (sharedOrder(local, baseById).join('\n') !== sharedOrder(base, localById).join('\n')) return null;

  const merged = [...server];
  const indexOf = (id: string | undefined) => merged.findIndex((block) => block.id === id);
  for (const [id, before] of baseById) {
    const after = localById.get(id);
    if (sameBlock(after, before)) continue;
    const theirs = serverById.get(id);
    if (!sameBlock(theirs, before) && !sameBlock(theirs, after)) return null;
    const at = indexOf(id);
    if (at < 0) continue;
    if (after) merged[at] = after;
    else merged.splice(at, 1);
  }
  for (const [position, block] of local.entries()) {
    if (baseById.has(block.id)) continue;
    const theirs = serverById.get(block.id);
    if (theirs) {
      if (!sameBlock(theirs, block)) return null;
      continue;
    }
    const anchor = local
      .slice(0, position)
      .reverse()
      .find((earlier) => indexOf(earlier.id) >= 0);
    merged.splice(anchor ? indexOf(anchor.id) + 1 : 0, 0, block);
  }
  return merged;
}

/**
 * Carries an offline document's edits on its seed into `target`, the server's document of another generation.
 * @param description The text the offline seed was built from.
 * @returns False, with `target` untouched, when the edits conflict with the server's changes.
 */
export function rebaseSeedEdits(description: string | null, local: Y.Doc, target: Y.Doc): boolean {
  const blocksOf = (doc: Y.Doc) => yDocToBlocks(editor(), doc, yjsFragmentName);
  const baseDoc = new Y.Doc();
  try {
    Y.applyUpdate(baseDoc, encodeSeed(parseDescription(description), 1));
    const server = blocksOf(target);
    const merged = mergeBlocks(blocksOf(baseDoc), blocksOf(local), server);
    if (!merged) return false;
    if (merged !== server) target.transact(() => blocksToYXmlFragment(editor(), merged, target.getXmlFragment(yjsFragmentName)));
    return true;
  } finally {
    baseDoc.destroy();
  }
}
