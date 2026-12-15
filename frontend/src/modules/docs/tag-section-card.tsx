// review:unreviewed

import { type ReactNode, Suspense } from 'react';
import { spyAnchorId } from '~/hooks/scroll-spy';
import { HashUrlButton } from '~/modules/common/hash-url-button';
import { HighlightText } from '~/modules/common/match-highlight/highlight-text';
import type { DocsReference } from '~/modules/docs/helpers/reference-links';
import { SpecText } from '~/modules/docs/spec-text';
import { usePrerenderSection, usePrerenderTrigger } from '~/modules/docs/use-prerender';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '~/modules/ui/card';
import { Collapsible, CollapsibleContent } from '~/modules/ui/collapsible';
import { cn } from '~/utils/cn';

interface TagSectionCardProps {
  reference: DocsReference;
  name: string;
  /** Scroll-spy id; the copied link points to it. */
  sectionId: string;
  description?: string;
  isOpen: boolean;
  children: ReactNode;
  /** Opens below the card; prerendered hidden on hover or focus of the card's content. */
  details: ReactNode;
}

export function TagSectionCard({ reference, name, sectionId, description, isOpen, children, details }: TagSectionCardProps) {
  const { shouldMount, style } = usePrerenderSection(reference, name, isOpen);
  const { prerender } = usePrerenderTrigger(reference);
  const prerenderDetails = () => prerender(name);

  return (
    <Collapsible open={isOpen}>
      <Card id={spyAnchorId(sectionId)} className={cn('border-0', isOpen && 'rounded-b-none')}>
        <CardHeader className="group/hash-url">
          <CardTitle level={2} className="gap-2 text-2xl leading-12">
            <HighlightText text={name} />
            <HashUrlButton hash={sectionId} />
          </CardTitle>
          {description && (
            <CardDescription className="max-w-measure my-2 text-base">
              <SpecText text={description} />
            </CardDescription>
          )}
        </CardHeader>
        <CardContent className="flex flex-col gap-4" onMouseEnter={prerenderDetails} onFocus={prerenderDetails}>
          {children}
        </CardContent>
      </Card>

      {shouldMount && (
        <CollapsibleContent keepMounted animated={false}>
          <div style={style}>
            <Suspense>{details}</Suspense>
          </div>
        </CollapsibleContent>
      )}
    </Collapsible>
  );
}
