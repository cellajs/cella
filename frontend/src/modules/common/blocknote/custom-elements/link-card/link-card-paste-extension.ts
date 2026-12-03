import { createExtension, type ExtensionOptions, type Props } from '@blocknote/core';
import { onlineManager } from '@tanstack/react-query';
import { Plugin, PluginKey } from 'prosemirror-state';
import type { ResolveLinkCardResponse } from 'sdk';
import type { linkCardConfig } from 'shared/documents/blocknote-schema-configs';
import { isLinkCardUrl } from 'shared/documents/validate-block-media-urls';
import { linkCardsExtension } from '~/modules/common/blocknote/custom-elements/link-card/link-card-block';
import { resolveLinkCardOptions } from '~/modules/common/blocknote/custom-elements/link-card/query';
import type { AnyBlockNoteEditor } from '~/modules/common/blocknote/types';
import { queryClient } from '~/query/query-client';

const pluginKey = new PluginKey('link-card-paste');

/** prosemirror-history's `closeHistory` sets this meta, and BlockNote's Yjs undo starts a new step on it too. */
const closeHistoryMeta = 'closeHistory$';

interface LinkCardPasteOptions {
  /** Whom the API reads a card for, read per paste; undefined where the editor makes no cards. */
  getScope: () => { tenantId: string; organizationId: string } | undefined;
}

/** The https link pasted text consists of, the one kind the API reads; undefined for any other text. */
const pastedLink = (data: DataTransfer | null): string | undefined => {
  const text = data?.getData('text/plain').trim();
  if (!text || /\s/.test(text) || !isLinkCardUrl(text) || new URL(text).protocol !== 'https:') return undefined;
  return text;
};

const setResolving = (editor: AnyBlockNoteEditor, blockId: string, on: boolean) => {
  editor.getExtension(linkCardsExtension)?.store.setState(({ resolving }) => {
    const next = new Set(resolving);
    if (on) next.add(blockId);
    else next.delete(blockId);
    return { resolving: next };
  });
};

type LinkCardProps = Props<typeof linkCardConfig.propSchema>;

/** The answer as props; the card keeps the link as pasted, wherever its redirects ended. */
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

/** Writes the API's answer into a card still in the document, outside the undo history: an undo still turns the card into its link. */
const writeCard = (editor: AnyBlockNoteEditor, blockId: string, props: Partial<LinkCardProps>) => {
  if (!editor.getBlock(blockId)) return;
  editor.transact((tr) => {
    tr.setMeta('addToHistory', false);
    editor.updateBlock(blockId, { props });
  });
};

const resolveInto = async (editor: AnyBlockNoteEditor, blockId: string, url: string, scope: { tenantId: string; organizationId: string }) => {
  setResolving(editor, blockId, true);
  try {
    const card = await queryClient.getMutationCache().build(queryClient, resolveLinkCardOptions).execute({ path: scope, body: { url } });
    writeCard(editor, blockId, cardProps(card));
  } catch {
    writeCard(editor, blockId, { fetchStatus: 'failed' });
  } finally {
    setResolving(editor, blockId, false);
  }
};

/**
 * Makes a link pasted on a line of its own a card, in two undo steps: the plain link, then the card in its place, so
 * one undo leaves the link. Text around the cursor, another kind of URL, an offline editor and blocks copied from an
 * editor of the app paste as before.
 */
export const linkCardPasteExtension = createExtension(({ editor, options }: ExtensionOptions<LinkCardPasteOptions>) => ({
  key: 'linkCardPaste' as const,
  prosemirrorPlugins: [
    new Plugin({
      key: pluginKey,
      props: {
        handleDOMEvents: {
          paste: (_view, event) => {
            const scope = options.getScope();
            const url = pastedLink(event.clipboardData);
            if (!scope || !url || !editor.isEditable || !onlineManager.isOnline() || event.clipboardData?.types.includes('blocknote/html')) {
              return false;
            }
            const { block } = editor.getTextCursorPosition();
            const ownLine = block.type === 'paragraph' && Array.isArray(block.content) && block.content.length === 0 && block.children.length === 0;
            if (!ownLine) return false;

            event.preventDefault();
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
            void resolveInto(editor, card.id, url, scope);
            return true;
          },
        },
      },
    }),
  ],
}));
