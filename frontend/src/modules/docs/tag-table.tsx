// review:unreviewed

import { Link, useNavigate } from '@tanstack/react-router';
import type { ComponentProps } from 'react';
import type { GenTagsByKind } from 'sdk/docs-types';
import { objectKeys } from 'shared/utils/object-keys';
import { scrollToSectionById } from '~/hooks/scroll-spy';
import type { TKey } from '~/lib/i18n-locales';
import { DataTable } from '~/modules/common/data-table/data-table';
import type { TableColumn } from '~/modules/common/data-table/types';
import { HighlightText } from '~/modules/common/match-highlight/highlight-text';
import { type DocsReference, docsReferences } from '~/modules/docs/helpers/reference-links';
import { Badge } from '~/modules/ui/badge';
import { isModifiedClick } from '~/utils/is-modified-click';

interface TagHashLinkProps extends Pick<ComponentProps<'a'>, 'dir' | 'children'> {
  reference: DocsReference;
  tagName: string;
  hash: string;
  tabIndex: number;
}

/** Queues the scroll before navigating: the scroll store retries until the section is laid out. */
export function TagHashLink({ reference, tagName, hash, tabIndex, dir, children }: TagHashLinkProps) {
  const navigate = useNavigate();
  const search = (prev: Record<string, unknown>) => ({ ...prev, [docsReferences[reference].tagParam]: tagName });

  return (
    <Link
      to="."
      {...{ search, hash, tabIndex }}
      replace
      onClick={(event) => {
        if (isModifiedClick(event)) return;
        event.preventDefault();
        scrollToSectionById(hash);
        void navigate({ to: '.', search, hash, replace: true, resetScroll: false });
      }}
      resetScroll={false}
      draggable={false}
      className="group/link flex h-full min-w-0 flex-1 items-center font-mono text-sm outline-hidden"
    >
      {/* The underline sits on the text alone, while the whole cell takes the click */}
      <span
        dir={dir}
        className="group-active/link:press link-decoration min-w-0 flex-1 truncate text-left group-hover/link:underline group-active/link:decoration-current"
      >
        {children}
      </span>
    </Link>
  );
}

interface TagTableProps<T> {
  resource: TKey;
  rows: T[];
  columns: TableColumn<T>[];
  rowKeyGetter: (row: T) => string;
  hideHeader?: boolean;
}

/** One tag's operations or schemas: short enough that the header scrolls away with the table. */
export function TagTable<T>({ resource, rows, columns, rowKeyGetter, hideHeader }: TagTableProps<T>) {
  return (
    <DataTable<T>
      className="mb-0"
      {...{ resource, columns, rows, rowKeyGetter, hideHeader }}
      rowHeight={36}
      enableVirtualization={false}
      enableStickyHeader={false}
    />
  );
}

export function TagBadges({ kind, values }: { kind: keyof GenTagsByKind; values: string[] }) {
  return (
    <div className="flex flex-wrap gap-1">
      {values.map((tag) => (
        <Badge key={tag} variant={kind === 'maintainer' ? 'secondary' : 'outline'}>
          {/* One span: the badge's flex gap would split a mark from the rest of the word */}
          <span>
            <HighlightText text={tag} />
          </span>
        </Badge>
      ))}
    </div>
  );
}

/** Distinct tag kinds in first-seen order. */
export function collectTagKinds(items: { tagsByKind: GenTagsByKind }[], exclude: (keyof GenTagsByKind)[] = []) {
  const kinds = new Set<keyof GenTagsByKind>();
  for (const item of items) {
    for (const kind of objectKeys(item.tagsByKind)) if (!exclude.includes(kind)) kinds.add(kind);
  }
  return [...kinds];
}
