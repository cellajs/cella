// review:unreviewed

import { Link } from '@tanstack/react-router';
import { ChevronRightIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ChannelEntityType } from 'shared';
import { CountBadge } from '~/modules/common/count-badge';
import { showsChannelTabsInMenu } from '~/modules/common/page/tab-routes';
import { getChannelRoute } from '~/modules/entities/channel-route';
import { useCan } from '~/modules/entities/use-can';
import { MenuSheetChannelTabs } from '~/modules/navigation/menu-sheet/channel-tabs';
import { FoldingChevron } from '~/modules/navigation/menu-sheet/folding-chevron';
import { organizationSections } from '~/modules/navigation/menu-sheet/helpers/menu-organizations';
import type { MenuListState } from '~/modules/navigation/menu-sheet/helpers/use-menu';
import { useMenuItemUnseenCount } from '~/modules/navigation/menu-sheet/helpers/use-menu-item-unseen-count';
import { RowEndSlot } from '~/modules/navigation/menu-sheet/row-end-slot';
import { hasSectionContent, MenuSheetSection, mayCreateIn } from '~/modules/navigation/menu-sheet/section';
import { NavSheetDivider } from '~/modules/navigation/nav-sheet-divider';
import type { UserMenu, UserMenuItem } from '~/modules/navigation/types';

const hasTabsInMenu = showsChannelTabsInMenu('organization');

interface MenuSheetOrganizationProps {
  organization: UserMenuItem;
  menu: UserMenu;
  listStateOf: (entityTypes: readonly ChannelEntityType[]) => MenuListState;
  /** True when the organization switcher above already identifies the organization. */
  hasSwitcher: boolean;
}

export function MenuSheetOrganization({ organization, menu, listStateOf, hasSwitcher }: MenuSheetOrganizationProps) {
  const { t } = useTranslation();
  // Only the organization's own count: the section rows below show the rest
  const unseenCount = useMenuItemUnseenCount(organization, true);
  const can = useCan();
  const sections = organizationSections(organization, menu)
    .map(({ options, items, listTypes }) => ({
      options,
      items,
      listState: listStateOf(listTypes),
      canCreate: mayCreateIn(can, options, [organization]),
    }))
    .filter(hasSectionContent);

  const badge = unseenCount > 0 && (
    <RowEndSlot className="ml-3">
      <CountBadge count={unseenCount} className="shrink-0" />
    </RowEndSlot>
  );

  return (
    <>
      {!hasSwitcher &&
        (hasTabsInMenu ? (
          <div className="flex items-center px-6 pt-3 pb-2">
            <h2 className="grow truncate text-base font-semibold">{organization.name}</h2>
            {badge}
          </div>
        ) : (
          <div className="px-3 py-2">
            <Link
              {...getChannelRoute(organization)}
              draggable={false}
              className="group/organization-link group/chevron-host focus-effect focus-inset hover:bg-hover flex h-12 items-center rounded-md px-3 transition-colors"
            >
              <div className="flex min-w-0 grow flex-col gap-0.5">
                <h2 className="truncate text-base leading-5 font-semibold">{organization.name}</h2>
                <span className="text-muted-foreground grid overflow-hidden text-xs font-medium">
                  <span className="truncate transition [grid-area:1/1] group-hover/organization-link:-translate-y-2 group-hover/organization-link:opacity-0 group-hover/organization-link:delay-300 group-focus-visible/organization-link:-translate-y-2 group-focus-visible/organization-link:opacity-0">
                    {t(organization.membership.role)}
                  </span>
                  <span className="translate-y-2 truncate opacity-0 transition [grid-area:1/1] group-hover/organization-link:translate-y-0 group-hover/organization-link:opacity-100 group-hover/organization-link:delay-300 group-focus-visible/organization-link:translate-y-0 group-focus-visible/organization-link:opacity-100">
                    {t('c:go_to_resource', { resource: t('c:organization') })}
                  </span>
                </span>
              </div>
              {badge}
              <FoldingChevron icon={ChevronRightIcon} folded={unseenCount > 0} className="ml-3 size-4" />
            </Link>
          </div>
        ))}
      {!hasSwitcher && <NavSheetDivider />}
      {hasTabsInMenu && <MenuSheetChannelTabs channel={organization} className="px-3 pb-2" />}
      {sections.map((section) => (
        <MenuSheetSection key={section.options.entityType} {...section} hasSiblings={sections.length > 1} organizationId={organization.id} />
      ))}
    </>
  );
}
