// review:unreviewed

import { useTranslation } from 'react-i18next';
import type { TenantKind } from 'shared';
import { Badge } from '~/modules/ui/badge';
import { cn } from '~/utils/cn';

/** Each kind's soft color: its badge in the table and its option in the search. */
const kindColors = {
  live: { variant: 'success', intent: 'intent-success' },
  test: { variant: 'info', intent: 'intent-info' },
  demo: { variant: 'muted', intent: 'intent-muted-foreground' },
} as const satisfies Record<TenantKind, { variant: 'success' | 'info' | 'muted'; intent: string }>;

export function TenantKindBadge({ kind }: { kind: TenantKind }) {
  const { t } = useTranslation();
  return (
    <Badge variant={kindColors[kind].variant} soft>
      {t(`c:${kind}`)}
    </Badge>
  );
}

/** A picked option keeps its tint and takes a full-color border; a highlighted one darkens its tint in place of the item's gray. */
export const kindOptionClass = (kind: TenantKind) =>
  cn(
    kindColors[kind].intent,
    'soft-bg soft-border soft-text aria-selected:soft-border-strong',
    'data-highlighted:soft-bg data-highlighted:soft-text data-highlighted:bg-hover-layer active:soft-bg active:bg-hover-layer',
  );
