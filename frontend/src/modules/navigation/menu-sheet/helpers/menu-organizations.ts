// review status:unreviewed

import { useParams } from '@tanstack/react-router';
import { menuSections } from 'shared';
import { getMenuSection } from '~/lib/entity-modules';
import { sortAndFilterMenu } from '~/modules/navigation/menu-sheet/helpers/menu-rows';
import type { MenuSectionOptions } from '~/modules/navigation/menu-sheet/section';
import type { UserMenu, UserMenuItem } from '~/modules/navigation/types';
import { getRouteOrganizationId } from '~/query/lists/org-tenant-ids';
import { getRouter } from '~/routes/-router-instance';
import { channelRouteConfig } from '~/routes-config.app';

export const menuOrganizations = (menu: UserMenu): UserMenuItem[] =>
  Object.values(menu).flatMap((items) => items.filter((item) => item.entityType === 'organization'));

/** On another organization's page or the organizations page, opens the lobby of `organization` to match the menu. */
export function openOrganizationLobby(organization: Pick<UserMenuItem, 'id' | 'slug' | 'tenantId'>) {
  const routeOrganizationId = getRouteOrganizationId();
  if (routeOrganizationId === organization.id) return;
  const isOrganizationsPage = getRouter().state.matches.some((match) => match.routeId === '/_app/organizations');
  if (!routeOrganizationId && !isOrganizationsPage) return;
  getRouter().navigate({ to: '/$tenantId/$organizationSlug', params: { tenantId: organization.tenantId, organizationSlug: organization.slug } });
}

/** The id of the organization whose pages are open; its route param may be a slug or an id. */
export function useRouteOrganizationId(organizations: UserMenuItem[]): string | undefined {
  const params = useParams({ strict: false }) as Record<string, string | undefined>;
  const idOrSlug = params[channelRouteConfig.organization.paramName];
  if (!idOrSlug) return undefined;

  return organizations.find((item) => item.tenantId === params.tenantId && (item.slug === idOrSlug || item.id === idOrSlug))?.id;
}

/** A nav bar button's pick only; without buttons, the switcher's pick, the page's, the last opened, or the first. */
export function pickMenuOrganization(organizations: UserMenuItem[], hasOrganizationButtons: boolean, candidateIds: (string | null | undefined)[]) {
  const ids = hasOrganizationButtons ? candidateIds.slice(0, 1) : candidateIds;
  for (const id of ids) {
    const organization = id && organizations.find((item) => item.id === id);
    if (organization) return organization;
  }
  return hasOrganizationButtons ? undefined : sortAndFilterMenu(organizations, 'active')[0];
}

/** An organization's menu sections: its submenu, plus the organization's items from every other section. */
export function organizationSections(organization: UserMenuItem, menu: UserMenu) {
  const menuItems = Object.values(menu).flat();

  return menuSections.flatMap(({ entityType, nestedType }) => {
    const sectionType = entityType === 'organization' ? nestedType : entityType;
    const options: MenuSectionOptions | undefined = sectionType ? getMenuSection(sectionType) : undefined;
    if (!options) return [];

    const items =
      entityType === 'organization'
        ? (organization.submenu ?? [])
        : menuItems.filter((item) => item.entityType === entityType && item.membership.organizationId === organization.id);
    return [{ options, items }];
  });
}
