// review:reviewed by:flipvanhaaren (2026-12-14, be3f324a)

import { createFileRoute, stripSearchParams } from '@tanstack/react-router';
import { usersRouteSearchParamsSchema, usersSearchDefaults } from '~/modules/user/search-params-schemas';
import { UsersTable } from '~/modules/user/table/users-table';
import { withSuspense } from '~/routes/-route-utils';
import { tabHead } from '~/utils/app-title';

export const Route = createFileRoute('/_app/system/users')({
  staticData: { navTab: { id: 'users', label: 'c:user_other', description: 'c:tab_users.text', order: 20 } },
  validateSearch: usersRouteSearchParamsSchema,
  search: { middlewares: [stripSearchParams(usersSearchDefaults)] },
  head: ({ match }) => tabHead(match),
  component: withSuspense(UsersTable),
});
