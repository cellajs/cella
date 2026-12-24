// review:reviewed by:flipvanhaaren (2026-12-16, c60fada3)

import type { ReactNode } from 'react';
import { spyAnchorId } from '~/hooks/scroll-spy';
import { HashUrlButton } from '~/modules/common/hash-url-button';
import { type LegalPageId, legalConfig } from '~/modules/legal/legal-config';
import { legalOverviewId } from '~/modules/legal/legal-types';
import { cn } from '~/utils/cn';

interface LegalSectionProps<S extends LegalPageId> {
  page: S;
  id: (typeof legalConfig)[S]['sections'][number]['id'];
  /** The overview's "Last updated" date, written out. */
  lastUpdated?: string;
  children: ReactNode;
}

export function LegalSection<S extends LegalPageId>({ page, id, lastUpdated, children }: LegalSectionProps<S>) {
  const label = legalConfig[page].sections.find((section) => section.id === id)?.label ?? null;
  // No id on the overview: its anchor sits on the page wrapper, and an id identifies one element.
  const isOverview = id === legalOverviewId;

  return (
    <section id={isOverview ? undefined : spyAnchorId(id)} aria-label={label ?? undefined} className={cn(!isOverview && 'mb-4 pt-4')}>
      {label && (
        <h3 className="group/hash-url">
          {label}
          <HashUrlButton className="ms-2" hash={id} />
        </h3>
      )}
      {lastUpdated && <p className="text-muted-foreground text-sm">Last updated: {lastUpdated}</p>}
      {children}
    </section>
  );
}
