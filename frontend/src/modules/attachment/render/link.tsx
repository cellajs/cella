// review:unreviewed

import { ExternalLinkIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { type LinkAttachment, linkHostname } from '~/modules/attachment/helpers/link-attachment';
import { Button } from '~/modules/ui/button';

interface RenderLinkProps {
  linkCard: LinkAttachment['linkCard'];
  /** The row's name, which holds the page's title. */
  title: string;
}

/** A link attachment where a file would show: the page's picture, site, title and description, and the button that opens it. */
export function RenderLink({ linkCard, title }: RenderLinkProps) {
  const { t } = useTranslation();
  const { url, image, icon, description } = linkCard;

  return (
    <div className="bg-card m-auto flex max-h-full w-[95vw] max-w-lg flex-col overflow-hidden rounded-lg border">
      {image && <img src={image} alt="" className="aspect-video min-h-0 w-full object-cover" draggable={false} />}
      <div className="flex flex-col gap-2 p-4">
        <p className="text-muted-foreground flex items-center gap-1.5 text-sm">
          {icon && <img src={icon} alt="" className="size-4 rounded-sm" draggable={false} />}
          <span className="truncate">{linkHostname(url)}</span>
        </p>
        <p className="line-clamp-2 font-medium">{title}</p>
        {description && <p className="text-muted-foreground line-clamp-4 text-sm">{description}</p>}
        <Button className="mt-2 self-start" render={<a href={url} target="_blank" rel="noopener noreferrer" />}>
          <ExternalLinkIcon />
          {t('c:open_link')}
        </Button>
      </div>
    </div>
  );
}
