// review:unreviewed

import { getMenuSection } from '~/lib/entity-modules';
import { ErrorPlaceholder } from '~/modules/common/content-placeholder';
import { CenteredPage } from '~/modules/common/page/centered-page';
import { useMenu } from '~/modules/navigation/menu-sheet/helpers/use-menu';
import { MenuSheetSection } from '~/modules/navigation/menu-sheet/section';
import { NoOrganizationAlert } from '~/modules/organization/no-organization-alert';
import { Skeleton } from '~/modules/ui/skeleton';
import { useCurrentUser } from '~/modules/user/user-store';

/** The menu's organizations section as a page: the rail has no room to create, hide or reorder organizations. */
export function OrganizationsPage() {
  const user = useCurrentUser();
  const { menu, isLoading, error } = useMenu(user.id);
  const options = getMenuSection('organization');

  if (!options) return null;

  return (
    <CenteredPage className="container max-w-2xl">
      {error ? (
        <ErrorPlaceholder error={error} />
      ) : (
        <MenuSheetSection
          options={options}
          items={menu.organization}
          surface="page"
          emptyState={isLoading ? <MenuRowsSkeleton /> : <NoOrganizationAlert />}
        />
      )}
    </CenteredPage>
  );
}

/** As high as the menu rows that take its place. */
function MenuRowsSkeleton() {
  return Array.from({ length: 3 }).map((_, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton placeholder.
    <div key={index} className="flex h-12 items-center gap-1">
      <Skeleton className="mx-3 size-8 shrink-0" />
      <Skeleton className="h-4 w-40" />
    </div>
  ));
}
