// review:unreviewed

import { createExtension, createStore } from '@blocknote/core';
import { createReactBlockSpec, type ReactCustomBlockRenderProps, useExtensionState } from '@blocknote/react';
import { useTranslation } from 'react-i18next';
import { linkCardConfig } from 'shared/documents/blocknote-schema-configs';
import { isLinkCardUrl, safeLinkCardProps } from 'shared/documents/validate-block-media-urls';
import type { AnyBlockNoteEditor } from '~/modules/common/blocknote/types';
import { Skeleton } from '~/modules/ui/skeleton';
import { cn } from '~/utils/cn';

/** Cards waiting on the API, which show a placeholder; local to this editor, never stored or synced. */
export const linkCardsExtension = createExtension(() => ({
  key: 'linkCards' as const,
  store: createStore<{ resolving: ReadonlySet<string> }>({ resolving: new Set() }),
}));

export const linkCardsStore = (editor: AnyBlockNoteEditor) => {
  const extension = editor.getExtension(linkCardsExtension);
  if (!extension) throw new Error('The editor has no link cards extension');
  return extension.store;
};

type LinkCardRenderProps = ReactCustomBlockRenderProps<typeof linkCardConfig>;
type LinkCardProps = LinkCardRenderProps['block']['props'];

/** Goes with `data-link-card`, which keeps the editor's link rules (styles.css) off the card. */
const cardClass = 'border-input flex w-full max-w-xl overflow-hidden rounded-md border no-underline';

interface LinkCardViewProps {
  props: LinkCardProps;
  resolving?: boolean;
  failedNote?: boolean;
}

/** `resolving` while this editor waits on the API; `failedNote` says when a link has no card. */
function LinkCardView({ props, resolving = false, failedNote = false }: LinkCardViewProps) {
  const { t } = useTranslation();
  const { url, title, description, image, icon } = safeLinkCardProps(props);
  // An open document may hold what a client wrote through Yjs: a url that is no link shows as its text.
  if (!url) return <p>{typeof props.url === 'string' ? props.url : ''}</p>;

  // Never the page's own name for its site, which may claim any site.
  const hostname = new URL(url).hostname.replace(/^www\./, '');
  const link = { href: url, target: '_blank', rel: 'noopener noreferrer', contentEditable: false } as const;

  if (resolving) {
    return (
      <a {...link} data-link-card="" className={cardClass} aria-busy="true">
        <span className="flex w-full flex-col gap-2 p-3">
          <span className="sr-only">{t('c:reading_link', { hostname })}</span>
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-3 w-full" />
          <span className="text-muted-foreground text-xs">{hostname}</span>
        </span>
      </a>
    );
  }

  if (props.fetchStatus !== 'ok') {
    return (
      <p>
        <a {...link}>{url}</a>
        {props.fetchStatus === 'failed' && failedNote && (
          <span className="text-muted-foreground block text-xs">{t('error:link_card_unavailable')}</span>
        )}
      </p>
    );
  }

  return (
    <a {...link} data-link-card="" className={cn(cardClass, 'hover:bg-hover transition-colors')}>
      <span className="flex min-w-0 grow flex-col gap-1 p-3">
        <span className="text-foreground line-clamp-2 font-medium">{title || hostname}</span>
        {description && <span className="text-muted-foreground line-clamp-2 text-sm">{description}</span>}
        <span className="text-muted-foreground mt-auto flex items-center gap-1.5 pt-1 text-xs">
          {icon && <img src={icon} alt="" className="size-4 rounded-sm" draggable={false} />}
          {hostname}
        </span>
      </span>
      {image && <img src={image} alt="" className="w-28 shrink-0 object-cover sm:w-40" draggable={false} />}
    </a>
  );
}

function LiveLinkCard({ block, editor }: LinkCardRenderProps) {
  const resolving = useExtensionState(linkCardsExtension, { editor, selector: (state) => state.resolving.has(block.id) });
  return <LinkCardView props={block.props} resolving={resolving} failedNote={editor.isEditable} />;
}

function LinkCardBlock({ block, editor }: LinkCardRenderProps) {
  if (editor.headless) return <LinkCardView props={block.props} />;
  return <LiveLinkCard block={block} editor={editor} />;
}

/** A link the API has no card for, or that another editor still resolves, shows as the link. */
export const linkCardBlock = createReactBlockSpec(
  linkCardConfig,
  {
    render: LinkCardBlock,
    toExternalHTML: ({ block }) => {
      const { url, title } = safeLinkCardProps(block.props);
      return <p>{isLinkCardUrl(url) ? <a href={url}>{title || url}</a> : url}</p>;
    },
  },
  [linkCardsExtension()],
);
