// review:unreviewed

import { useEffect, useState } from 'react';
import { maxTextFileBytes, readTextUpTo } from '~/modules/attachment/helpers/read-text';
import type { MediaPlayerProps } from '~/modules/attachment/render/attachment-render';
import { FileContent } from '~/modules/common/blocknote/custom-elements/media/file-content';
import { Spinner } from '~/modules/common/spinner';
import { cn } from '~/utils/cn';

interface RenderTextProps extends MediaPlayerProps {
  /** Its extension, else `contentType`, tells the format the text shows in. */
  filename: string;
  contentType: string;
}

/** Throws when the file is unreadable or past `maxTextFileBytes`; the viewer's error boundary offers the download. */
export function RenderText({ src, filename, contentType, className }: RenderTextProps) {
  const [loaded, setLoaded] = useState<{ src: string; text: string | null } | null>(null);

  useEffect(() => {
    let active = true;
    void fetch(src)
      .then((response) => (response.ok ? readTextUpTo(response, maxTextFileBytes) : undefined))
      .catch(() => undefined)
      .then((text) => {
        if (active) setLoaded({ src, text: text ?? null });
      });
    return () => {
      active = false;
    };
  }, [src]);

  if (loaded?.src !== src) return <Spinner size="lg" />;
  if (loaded.text === null) throw new Error('The text file cannot be shown');

  return (
    <div className={cn('bg-card overflow-auto rounded-md border p-4 select-text', className)}>
      <FileContent name={filename} mimeType={contentType} text={loaded.text} />
    </div>
  );
}
