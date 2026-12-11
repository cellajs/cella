// review status:unreviewed

import { useEffect, useState } from 'react';
import { readTextUpTo } from '~/modules/attachment/helpers/read-text';
import type { MediaPlayerProps } from '~/modules/attachment/render/attachment-render';
import { Spinner } from '~/modules/common/spinner';
import { cn } from '~/utils/cn';

/** A text file past this size is left to the download. */
const maxTextBytes = 512 * 1024;

/** Throws when the file is unreadable or past `maxTextBytes`; the viewer's error boundary offers the download. */
export function RenderText({ src, className }: MediaPlayerProps) {
  const [loaded, setLoaded] = useState<{ src: string; text: string | null } | null>(null);

  useEffect(() => {
    let active = true;
    fetch(src)
      .then((response) => (response.ok ? readTextUpTo(response, maxTextBytes) : undefined))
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
    <pre
      className={cn('bg-card text-card-foreground overflow-auto rounded-md border p-4 font-mono text-sm whitespace-pre-wrap select-text', className)}
    >
      {loaded.text}
    </pre>
  );
}
