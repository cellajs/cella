// review:unreviewed

import { getMenuSection } from '~/lib/entity-modules';
import { CenteredPage } from '~/modules/common/page/centered-page';
import { useMenu } from '~/modules/navigation/menu-sheet/helpers/use-menu';
import { MenuSheetSection } from '~/modules/navigation/menu-sheet/section';
import { NoOrganizationAlert } from '~/modules/organization/no-organization-alert';
import { useCurrentUser } from '~/modules/user/user-store';

/** The menu's organizations section as a page: the rail has no room to create, hide or reorder organizations. */
export function OrganizationsPage() {
  const user = useCurrentUser();
  const { menu, listStateOf } = useMenu(user.id);
  const options = getMenuSection('organization');

  if (!options) return null;

  return (
    <CenteredPage className="container max-w-2xl">
      <MenuSheetSection
        options={options}
        items={menu.organization}
        listState={listStateOf(['organization'])}
        surface="page"
        emptyState={<NoOrganizationAlert />}
      />
    </CenteredPage>
  );
}
