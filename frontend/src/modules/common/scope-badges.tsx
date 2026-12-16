// review:unreviewed

import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { isTKey } from '~/lib/i18n-locales';
import { Badge } from '~/modules/ui/badge';

/** Reads a `<entity>:<read|write>` scope out in words, from the entity's plural key. */
export const scopeLabel = (t: TFunction, scope: string) => {
  const [entity, verb] = scope.split(':');
  const plural = `c:${entity}_other`;
  const resource = isTKey(plural) ? t(plural) : entity;
  return t(verb === 'read' ? 'c:scope_read' : 'c:scope_write', { resource });
};

export function ScopeBadges({ scopes, withLabels }: { scopes: string[]; withLabels?: boolean }) {
  const { t } = useTranslation();

  return (
    <ul className="flex flex-wrap items-center gap-1">
      {scopes.map((scope) => (
        <li key={scope} className="flex items-center gap-2">
          <Badge variant="secondary" className="font-mono">
            {scope}
          </Badge>
          {withLabels && <span className="text-sm">{scopeLabel(t, scope)}</span>}
        </li>
      ))}
    </ul>
  );
}
