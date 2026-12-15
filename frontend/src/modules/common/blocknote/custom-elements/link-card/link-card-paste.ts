// review:unreviewed

import type { Props } from '@blocknote/core';
import { onlineManager } from '@tanstack/react-query';
import type { ResolveLinkCardResponse } from 'sdk';
import type { linkCardConfig } from 'shared/documents/blocknote-schema-configs';
import { isLinkCardUrl } from 'shared/documents/validate-block-media-urls';
import { linkCardsStore } from '~/modules/common/blocknote/custom-elements/link-card/link-card-block';
import { resolveLinkCardOptions } from '~/modules/common/blocknote/custom-elements/link-card/query';
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';
import { isEmptyParagraph } from '~/modules/common/blocknote/uploads/file-blocks';
import { queryClient } from '~/query/query-client';
import type { QueryOrgContext } from '~/query/types';

/** prosemirror-history's `closeHistory` sets this meta, and BlockNote's Yjs undo starts a new step on it too. */
const closeHistoryMeta = 'closeHistory$';

/** The pasted text when it is a single https link, the only kind the API reads; else undefined. */
const pastedLink = (data: DataTransfer): string | undefined => {
  const text = data.getData('text/plain').trim();
  if (!text || /\s/.test(text) || !isLinkCardUrl(text) || new URL(text).protocol !== 'https:') return undefined;
  return text;
};

const setResolving = (editor: CustomBlockNoteEditor, blockId: string, on: boolean) => {
  linkCardsStore(editor).setState(({ resolving }) => {
    const next = new Set(resolving);
    if (on) next.add(blockId);
    else next.delete(blockId);
    return { resolving: next };
  });
};

type LinkCardProps = Props<typeof linkCardConfig.propSchema>;

/** Omits `url`: the card keeps the link as pasted, wherever its redirects end. */
const cardProps = (card: ResolveLinkCardResponse): Omit<LinkCardProps, 'url'> => ({
  title: card.title,
  description: card.description,
  publisher: card.publisher,
  type: card.type,
  image: card.image?.url ?? '',
  icon: card.icon?.url ?? '',
  width: card.image?.width ?? 0,
  height: card.image?.height ?? 0,
  fetchStatus: 'ok',
  fetchedAt: card.fetchedAt,
});

/** Writes outside the undo history: one undo still turns the card into its link. */
const writeCard = (editor: CustomBlockNoteEditor, blockId: string, props: Partial<LinkCardProps>) => {
  if (!editor.getBlock(blockId)) return;
  editor.transact((tr) => {
    tr.setMeta('addToHistory', false);
    editor.updateBlock(blockId, { props });
  });
};

const resolveInto = async (editor: CustomBlockNoteEditor, blockId: string, url: string, orgContext: QueryOrgContext) => {
  setResolving(editor, blockId, true);
  try {
    const card = await queryClient.getMutationCache().build(queryClient, resolveLinkCardOptions).execute({ path: orgContext, body: { url } });
    writeCard(editor, blockId, cardProps(card));
  } catch {
    writeCard(editor, blockId, { fetchStatus: 'failed' });
  } finally {
    setResolving(editor, blockId, false);
  }
};

/**
 * Turns a link pasted on an empty line into a card, in two undo steps: one undo leaves the plain link.
 * @returns false for any other paste, or without an `orgContext`
 */
export const pasteLinkCard = (editor: CustomBlockNoteEditor, data: DataTransfer, orgContext: QueryOrgContext | undefined) => {
  const url = pastedLink(data);
  if (!orgContext || !url || !onlineManager.isOnline() || data.types.includes('blocknote/html')) return false;
  const { block } = editor.getTextCursorPosition();
  if (!isEmptyParagraph(block)) return false;

  editor.updateBlock(block, { content: [{ type: 'link', href: url, content: url }] });
  const [card] = editor.transact((tr) => {
    tr.setMeta(closeHistoryMeta, true);
    // A card takes no cursor: typing goes on in the next block, or in a new line after the last.
    const next = editor.getNextBlock(block);
    const linkCard = { type: 'linkCard', props: { url } } as const;
    const inserted = editor.replaceBlocks([block.id], next ? [linkCard] : [linkCard, { type: 'paragraph' }]).insertedBlocks;
    editor.setTextCursorPosition(next ?? inserted[1], 'start');
    return inserted;
  });
  void resolveInto(editor, card.id, url, orgContext);
  return true;
};
