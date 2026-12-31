// review:unreviewed

import { useParams } from '@tanstack/react-router';
import { type ChannelEntityType, type MenuSection, menuSections } from 'shared';
import { getMenuSection } from '~/lib/entity-modules';
import { sortAndFilterMenu } from '~/modules/navigation/menu-sheet/helpers/menu-rows';
import type { MenuSectionOptions, UserMenu, UserMenuItem } from '~/modules/navigation/types';
import { getRouteOrganizationId } from '~/query/lists/route-organization';
import { getRouter } from '~/routes/-router-instance';

export const menuOrganizations = (menu: UserMenu): UserMenuItem[] =>
  Object.values(menu).flatMap((items) => items.filter((item) => item.entityType === 'organization'));

/** On another organization's page or the organizations page, opens the lobby of `organization` to match the menu. */
export function openOrganizationLobby(organization: Pick<UserMenuItem, 'id' | 'slug'>) {
  const routeOrganizationId = getRouteOrganizationId();
  if (routeOrganizationId === organization.id) return;
  const isOrganizationsPage = getRouter().state.matches.some((match) => match.routeId === '/_app/organizations');
  if (!routeOrganizationId && !isOrganizationsPage) return;
  getRouter().navigate({ to: '/@{$organizationSlug}', params: { organizationSlug: organization.slug } });
}

/** The id of the organization whose pages are open; its route param may be a slug or an id. */
export function useRouteOrganizationId(organizations: UserMenuItem[]): string | undefined {
  const params = useParams({ strict: false });
  const idOrSlug = params.organizationSlug;
  if (!idOrSlug) return undefined;

  return organizations.find((item) => item.slug === idOrSlug || item.id === idOrSlug)?.id;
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

const nestedTypes = new Set<ChannelEntityType | null>(menuSections.map(({ nestedType }) => nestedType));

/** The types whose lists a section shows the state of. A nested type counts with its parents: a section of its own holds only the rows filed under none. */
export function sectionListTypes({ entityType, nestedType }: MenuSection): ChannelEntityType[] {
  if (nestedType) return [entityType, nestedType];
  return nestedTypes.has(entityType) ? [] : [entityType];
}

/** An organization's menu sections: its submenu, plus the organization's items from every other section. */
export function organizationSections(organization: UserMenuItem, menu: UserMenu) {
  const menuItems = Object.values(menu).flat();

  return menuSections.flatMap((section) => {
    const { entityType, nestedType } = section;
    const sectionType = entityType === 'organization' ? nestedType : entityType;
    const options: MenuSectionOptions | undefined = sectionType ? getMenuSection(sectionType) : undefined;
    if (!sectionType || !options) return [];

    const items =
      entityType === 'organization'
        ? (organization.submenu ?? [])
        : menuItems.filter((item) => item.entityType === entityType && item.membership.organizationId === organization.id);
    return [{ options, items, listTypes: entityType === 'organization' ? [sectionType] : sectionListTypes(section) }];
  });
}
