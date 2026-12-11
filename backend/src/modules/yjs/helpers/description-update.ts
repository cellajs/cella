// review status:unreviewed

import { type Block, BlockNoteEditor } from '@blocknote/core';
import { blocksToYXmlFragment, yDocToBlocks } from '@blocknote/core/yjs';
import { serverBlockNoteSchema } from 'shared/documents/blocknote-server-schema';
import { yjsFragmentName } from 'shared/documents/yjs-protocol';
import { parseDescription } from 'shared/documents/yjs-seed';
import * as Y from 'yjs';

const createServerEditor = () => BlockNoteEditor.create({ schema: serverBlockNoteSchema });

let serverEditor: ReturnType<typeof createServerEditor> | undefined;

/**
 * One editor for every conversion, built on first use: schema construction is expensive and conversions are stateless.
 * A conversion never renders: BlockNote core runs here with no DOM and no jsdom.
 */
const editor = () => {
  serverEditor ??= createServerEditor();
  return serverEditor;
};

type ServerSchema = ReturnType<typeof createServerEditor>['schema'];
type ServerBlock = Block<ServerSchema['blockSchema'], ServerSchema['inlineContentSchema'], ServerSchema['styleSchema']>;
/**
 * The Yjs update from `state` (base and log, merged) to `description`; a concurrent edit in an unchanged block merges.
 * @returns The `update` event, null when nothing changes; a state-vector diff would add the delete set to every write.
 * @throws When the description does not convert.
 */
export function descriptionToUpdate(state: Uint8Array | null, description: string | null): Uint8Array | null {
  const blocks = parseDescription(description);
  const yDoc = new Y.Doc();
  try {
    if (state && state.length > 0) Y.applyUpdate(yDoc, state);
    const updates: Uint8Array[] = [];
    yDoc.on('update', (update: Uint8Array) => updates.push(update));
    // The fragment converter types full blocks; it fills a partial block's defaults like the seed converter.
    yDoc.transact(() => blocksToYXmlFragment(editor(), blocks as ServerBlock[], yDoc.getXmlFragment(yjsFragmentName)));
    if (updates.length === 0) return null;
    return updates.length === 1 ? updates[0] : Y.mergeUpdates(updates);
  } finally {
    yDoc.destroy();
  }
}

/** The state's blocks JSON, in the format of the entity's description; throws when the state does not parse. */
export function stateToBlocksJson(state: Uint8Array): string {
  const yDoc = new Y.Doc();
  try {
    Y.applyUpdate(yDoc, state);
    return JSON.stringify(yDocToBlocks(editor(), yDoc, yjsFragmentName));
  } finally {
    yDoc.destroy();
  }
}
