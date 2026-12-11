// review status:unreviewed

import { cn } from '~/utils/cn';

/** `prose` wraps only the heading: the cards and tables below keep their own styles. */
export function DocsPageHeader({ title, className }: { title: string; className?: string }) {
  return (
    <div className={cn('prose dark:prose-invert max-w-none', className)}>
      <h1 className="pt-6">{title}</h1>
    </div>
  );
}
