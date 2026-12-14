// review:flipvanhaaren status:reviewed (2026-12-14, be3f324a)

import { createFileRoute, stripSearchParams } from '@tanstack/react-router';
import { withSuspense } from '~/modules/common/with-suspense';
import { usersRouteSearchParamsSchema, usersSearchDefaults } from '~/modules/user/search-params-schemas';
import { UsersTable } from '~/modules/user/table/users-table';
import { tabHead } from '~/utils/app-title';

export const Route = createFileRoute('/_app/system/users')({
  staticData: { navTab: { id: 'users', label: 'c:user_other', description: 'c:tab_users.text' } },
  validateSearch: usersRouteSearchParamsSchema,
  search: { middlewares: [stripSearchParams(usersSearchDefaults)] },
  head: ({ match }) => tabHead(match),
  component: withSuspense(UsersTable),
});
