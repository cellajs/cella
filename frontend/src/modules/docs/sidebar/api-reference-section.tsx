// review status:unreviewed

import { useSuspenseQuery } from '@tanstack/react-query';
import { Link, useRouterState } from '@tanstack/react-router';
import { type ReactNode, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { expandRowLinkClass, handleExpandKeys, RowExpandToggle } from '~/modules/common/row-expand-toggle';
import { type DocsReference, docsReferences } from '~/modules/docs/helpers/reference-links';
import { operationsQueryOptions, schemasQueryOptions, tagsQueryOptions } from '~/modules/docs/query';
import { DocsSidebarSection, sidebarStickyRowClass } from '~/modules/docs/sidebar/docs-sidebar-section';
import { OperationsSidebar } from '~/modules/docs/sidebar/operations-sidebar';
import { SchemasSidebar } from '~/modules/docs/sidebar/schemas-sidebar';
import { Collapsible, CollapsibleContent } from '~/modules/ui/collapsible';
import { SidebarGroupContent } from '~/modules/ui/sidebar';
import { queryClient } from '~/query/query-client';
import { cn } from '~/utils/cn';

/** A group opens on its own route; a toggle overrides the default per group until the pathname changes. */
export function ApiReferenceSection({ label }: { label: string }) {
  const { t } = useTranslation();

  const { data: tags } = useSuspenseQuery(tagsQueryOptions);
  const { data: schemas } = useSuspenseQuery(schemasQueryOptions);

  // Narrow selects: the whole router state changes several times per navigation
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const activeOperationTag = useRouterState({ select: (state) => state.location.search.operationTag });
  const activeSchemaTag = useRouterState({ select: (state) => state.location.search.schemaTag });
  const hasQuery = useRouterState({ select: ({ location: { search } }) => !!search.q || !!search.filter });
  const isOperationsRoute = pathname === '/docs/operations';
  const isOperationsTableRoute = pathname === '/docs/operations/table';
  const isSchemasRoute = pathname === '/docs/schemas';

  const [overrides, setOverrides] = useState<Partial<Record<DocsReference, boolean>>>(() => {
    if (isOperationsRoute && !activeOperationTag && !hasQuery) return { operations: false };
    if (isSchemasRoute && !activeSchemaTag) return { schemas: false };
    return {};
  });
  const [prevPathname, setPrevPathname] = useState(pathname);
  if (prevPathname !== pathname) {
    setPrevPathname(pathname);
    setOverrides({});
  }

  const isOperationsOpen = overrides.operations ?? isOperationsRoute;
  const isSchemasOpen = overrides.schemas ?? isSchemasRoute;

  const prefetchOperations = () => {
    void queryClient.query(operationsQueryOptions).catch(() => {});
    void queryClient.query(tagsQueryOptions).catch(() => {});
  };

  return (
    <DocsSidebarSection label={label}>
      <ApiReferenceGroup
        reference="operations"
        label={t('c:operation', { count: 2 })}
        count={tags.reduce((sum, tag) => sum + tag.count, 0)}
        isActive={isOperationsRoute || isOperationsTableRoute}
        isOpen={isOperationsOpen}
        isOnRoute={isOperationsRoute}
        onToggle={() => setOverrides((prev) => ({ ...prev, operations: !isOperationsOpen }))}
        onPrefetch={prefetchOperations}
      >
        <OperationsSidebar activeTag={activeOperationTag} isOnRoute={isOperationsRoute} />
      </ApiReferenceGroup>
      <ApiReferenceGroup
        reference="schemas"
        label={t('c:schema', { count: 2 })}
        count={schemas.length}
        isActive={isSchemasRoute}
        isOpen={isSchemasOpen}
        isOnRoute={isSchemasRoute}
        onToggle={() => setOverrides((prev) => ({ ...prev, schemas: !isSchemasOpen }))}
      >
        <SchemasSidebar activeTag={activeSchemaTag} isOnRoute={isSchemasRoute} />
      </ApiReferenceGroup>
    </DocsSidebarSection>
  );
}

interface ApiReferenceGroupProps {
  reference: DocsReference;
  label: string;
  count: number;
  isActive: boolean;
  isOpen: boolean;
  /** On the group's own route the label toggles the group; elsewhere the label navigates. */
  isOnRoute: boolean;
  onToggle: () => void;
  onPrefetch?: () => void;
  children: ReactNode;
}

function ApiReferenceGroup({ reference, label, count, isActive, isOpen, isOnRoute, onToggle, onPrefetch, children }: ApiReferenceGroupProps) {
  return (
    <Collapsible open={isOpen}>
      <div className={cn(sidebarStickyRowClass, 'group/expand-row')} onMouseEnter={onPrefetch}>
        <Link
          to={docsReferences[reference].route}
          search={(prev) => prev}
          onFocus={onPrefetch}
          draggable={false}
          aria-expanded={isOpen}
          onClick={(event) => {
            if (!isOnRoute) return;
            event.preventDefault();
            onToggle();
          }}
          onKeyDown={(event) => handleExpandKeys(event, isOpen, onToggle)}
          className={cn(expandRowLinkClass, 'w-full justify-start pr-9', isActive && 'bg-accent font-semibold')}
        >
          <span>{label}</span>
          {!isOpen && <span className="text-faint-foreground text-xs">{count}</span>}
        </Link>
        <RowExpandToggle isExpanded={isOpen} onToggle={onToggle} />
      </div>
      <CollapsibleContent>
        <SidebarGroupContent>
          <Suspense fallback={null}>{children}</Suspense>
        </SidebarGroupContent>
      </CollapsibleContent>
    </Collapsible>
  );
}
