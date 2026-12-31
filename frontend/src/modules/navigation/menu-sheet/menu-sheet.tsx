// review:unreviewed

import { appConfig } from 'shared';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { getMenuSection } from '~/lib/entity-modules';
import { ErrorPlaceholder } from '~/modules/common/content-placeholder';
import { ContentKeyTransition } from '~/modules/common/sheeter/content-key-transition';
import { Spinner } from '~/modules/common/spinner';
import { useCan } from '~/modules/entities/use-can';
import { MenuSheetHeader } from '~/modules/navigation/menu-sheet/header';
import { menuEntityTypes } from '~/modules/navigation/menu-sheet/helpers/build-menu-from-cache';
import {
  menuOrganizations,
  pickMenuOrganization,
  sectionListTypes,
  useRouteOrganizationId,
} from '~/modules/navigation/menu-sheet/helpers/menu-organizations';
import { useMenu } from '~/modules/navigation/menu-sheet/helpers/use-menu';
import { MenuSheetOrganization } from '~/modules/navigation/menu-sheet/organization-menu';
import { OrganizationSwitcher } from '~/modules/navigation/menu-sheet/organization-switcher';
import { hasSectionContent, MenuSheetSection, mayCreateIn } from '~/modules/navigation/menu-sheet/section';
import { NavSheetFrame } from '~/modules/navigation/nav-sheet-frame';
import { useNavigationStore } from '~/modules/navigation/navigation-store';
import { OfflineMenuAlert } from '~/modules/navigation/offline-status';
import { useUserStore } from '~/modules/user/user-store';

const { navBar, menu: menuMode } = appConfig.navigation;
const isMenuPerOrganization = menuMode === 'perOrganization';

export function MenuSheet() {
  const user = useUserStore((state) => state.user);
  const isMobile = useBreakpointBelow('sm', false);
  const navSheetOrganizationId = useNavigationStore((state) => state.navSheetOrganizationId);
  const lastOrganizationId = useNavigationStore((state) => state.lastOrganizationId);
  // Only a desktop nav bar holds organization buttons; elsewhere the switcher picks
  const hasOrganizationButtons = navBar && !isMobile;

  const { menu, listStateOf } = useMenu(user?.id);
  const { isLoading, error, retry } = listStateOf(menuEntityTypes);
  const listsNothing = Object.values(menu).every((items) => !items.length);

  const can = useCan();
  const organizations = menuOrganizations(menu);
  const routeOrganizationId = useRouteOrganizationId(organizations);

  if (!user) return null;

  const organization = isMenuPerOrganization
    ? pickMenuOrganization(organizations, hasOrganizationButtons, [navSheetOrganizationId, routeOrganizationId, lastOrganizationId])
    : undefined;

  const menuSections = appConfig.menuStructure
    .flatMap((section) => {
      const options = getMenuSection(section.entityType);
      if (!options) return [];
      const listState = listStateOf(sectionListTypes(section));
      return [{ options, items: menu[section.entityType], listState, canCreate: mayCreateIn(can, options, organizations) }];
    })
    .filter(hasSectionContent);
  const renderedSections = menuSections.map((section) => (
    <MenuSheetSection key={section.options.entityType} {...section} hasSiblings={menuSections.length > 1} />
  ));

  return (
    // The open page's row has the hover fill until another item row has the pointer; its delay skips a brushed edge
    <NavSheetFrame panels className="group/menu-sheet">
      <MenuSheetHeader />
      {/* Not in the header, which hides from sm up when the nav bar has the home button */}
      <OfflineMenuAlert />
      {listsNothing && isLoading ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner size="lg" />
        </div>
      ) : listsNothing && error ? (
        <ErrorPlaceholder error={error} onRetry={retry} className="flex-1" />
      ) : (
        <>
          {organization && !hasOrganizationButtons && <OrganizationSwitcher organization={organization} />}
          <ContentKeyTransition contentKey={organization?.id ?? 'all'}>
            {organization ? (
              <MenuSheetOrganization organization={organization} menu={menu} listStateOf={listStateOf} hasSwitcher={!hasOrganizationButtons} />
            ) : (
              renderedSections
            )}
          </ContentKeyTransition>
        </>
      )}
    </NavSheetFrame>
  );
}
