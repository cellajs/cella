// review:unreviewed

import { ExternalLinkIcon, LockIcon, PlayIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { linkHostname } from 'shared/documents/link-card';
import type { LinkAttachment } from '~/modules/attachment/helpers/link-attachment';
import { LinkPlayer } from '~/modules/common/link-player';
import { Button } from '~/modules/ui/button';

interface RenderLinkProps {
  linkCard: LinkAttachment['linkCard'];
  /** The row's name, which holds the page's title. */
  title: string;
}

/**
 * A link attachment where a file would show: the page's picture, site, title and description, and the button that opens it.
 * A video page's play button loads the player its site declares in place of the picture.
 */
export function RenderLink({ linkCard, title }: RenderLinkProps) {
  const { t } = useTranslation();
  const [playing, setPlaying] = useState(false);
  const { url, kind, image, icon, description, playerUrl } = linkCard;
  const signIn = kind === 'signIn';

  return (
    <div className="bg-card m-auto flex max-h-full w-[95vw] max-w-lg flex-col overflow-hidden rounded-lg border">
      {playerUrl && playing ? (
        <LinkPlayer src={playerUrl} title={title} className="aspect-video w-full bg-black" />
      ) : (
        (image || playerUrl) && (
          <div className="bg-muted relative aspect-video min-h-0 w-full">
            {image && <img src={image} alt="" className="size-full object-cover" draggable={false} />}
            {playerUrl && (
              <button
                type="button"
                aria-label={t('c:play')}
                onClick={() => setPlaying(true)}
                className="absolute inset-0 m-auto flex size-12 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/75"
              >
                <PlayIcon className="size-5" fill="currentColor" />
              </button>
            )}
          </div>
        )
      )}
      <div className="flex flex-col gap-2 p-4">
        <p className="text-muted-foreground flex items-center gap-1.5 text-sm">
          {icon && <img src={icon} alt="" className="size-4 rounded-sm" draggable={false} />}
          <span className="truncate">{linkHostname(url)}</span>
          {signIn && <LockIcon className="size-3.5 shrink-0" aria-hidden />}
        </p>
        <p className="line-clamp-2 font-medium">{title}</p>
        {(signIn || description) && <p className="text-muted-foreground line-clamp-4 text-sm">{signIn ? t('c:sign_in_to_open') : description}</p>}
        <Button className="mt-2 self-start" render={<a href={url} target="_blank" rel="noopener noreferrer" />}>
          <ExternalLinkIcon />
          {t('c:open_resource', { resource: t('c:link') })}
        </Button>
      </div>
    </div>
  );
}
