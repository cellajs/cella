// review status:unreviewed

import type { ListUsersResponse } from 'sdk';
import type { z } from 'zod';
import type { usersSearchSchema } from '~/modules/user/search-params-schemas';

export type BaseUser = ListUsersResponse['results'][number];

export type UsersSearch = z.infer<typeof usersSearchSchema>;
