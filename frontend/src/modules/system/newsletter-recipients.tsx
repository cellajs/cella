// review:unreviewed

import { useTranslation } from 'react-i18next';
import type { Tenant } from 'sdk';
import { EntityAvatar } from '~/modules/common/entity-avatar';
import { EntityChip } from '~/modules/common/entity-chip';
import { Popover, PopoverContent, PopoverTrigger } from '~/modules/ui/popover';

type RecipientOrganization = NonNullable<Tenant['organization']>;

const namedCount = 2;
const stackedCount = 5;
// Holds the place of the "n more" button among the names `Intl.ListFormat` joins.
const moreSlot = '\u0000';

function MoreRecipients({ organizations }: { organizations: RecipientOrganization[] }) {
  const { t } = useTranslation();

  return (
    <Popover>
      <PopoverTrigger className="text-foreground link-inline focus-effect rounded-sm font-medium">
        {t('c:counted_more', { count: organizations.length })}
      </PopoverTrigger>
      <PopoverContent align="start" className="flex max-h-72 max-w-80 flex-col items-start gap-1.5 overflow-y-auto p-3">
        {organizations.map((organization) => (
          <EntityChip key={organization.id} entity={organization} />
        ))}
      </PopoverContent>
    </Popover>
  );
}

/** The organizations a newsletter goes to: their avatars stacked, the first names, and the rest in a popover. */
export function NewsletterRecipients({ organizations }: { organizations: RecipientOrganization[] }) {
  const { t, i18n } = useTranslation();

  // A third name takes about the room of "1 more"
  const named = organizations.length > namedCount + 1 ? organizations.slice(0, namedCount) : organizations;
  const rest = organizations.slice(named.length);
  const items = named.map(({ name }) => name);
  if (rest.length > 0) items.push(moreSlot);
  const parts = new Intl.ListFormat(i18n.language, { type: 'conjunction' }).formatToParts(items);

  return (
    <div className="flex items-center gap-3 px-4 pb-4">
      <div aria-hidden className="flex shrink-0">
        {organizations.slice(0, stackedCount).map((organization) => (
          <EntityAvatar key={organization.id} entity={organization} className="ring-background size-7 ring-2 not-first:-ml-1.5" />
        ))}
      </div>
      <p className="text-muted-foreground min-w-0 text-sm">
        {t('c:to')}{' '}
        {parts.map((part, index) => {
          if (part.type === 'literal') return part.value;
          // biome-ignore lint/suspicious/noArrayIndexKey: list parts are positional and never reordered.
          if (part.value === moreSlot) return <MoreRecipients key={index} organizations={rest} />;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: list parts are positional and never reordered.
            <strong key={index} className="text-foreground font-medium">
              {part.value}
            </strong>
          );
        })}
      </p>
    </div>
  );
}
