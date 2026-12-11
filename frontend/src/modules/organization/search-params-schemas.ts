// review status:unreviewed

import { zListOrganizationsQuery } from 'sdk/zod.gen';
import { listSearchDefaults } from '~/modules/common/search-params-schemas';

/** The API's default: the caller's menu order. */
export const organizationsSearchDefaults = listSearchDefaults(zListOrganizationsQuery);
