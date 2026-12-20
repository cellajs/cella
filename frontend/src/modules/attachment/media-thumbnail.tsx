// review:unreviewed

import { FilePlaceholder } from '~/modules/common/file-placeholder';
import { Avatar, AvatarFallback, AvatarImage } from '~/modules/ui/avatar';
import { cn } from '~/utils/cn';

interface MediaThumbnailProps {
  url?: string | null;
  contentType: string;
  name: string;
  className?: string;
}

export function MediaThumbnail({ url, contentType, name, className }: MediaThumbnailProps) {
  const isImage = !!url && contentType.startsWith('image/');
  const fallback = <FilePlaceholder contentType={contentType} />;

  // A tile the size of an image thumbnail shows the icon is one too
  if (!isImage)
    return <span className={cn('bg-foreground/5 flex size-8 shrink-0 items-center justify-center rounded-md', className)}>{fallback}</span>;

  return (
    <Avatar className={cn('bg-muted rounded-md', className)}>
      <AvatarImage src={url ?? undefined} alt={name} draggable={false} />
      <AvatarFallback>{fallback}</AvatarFallback>
    </Avatar>
  );
}
