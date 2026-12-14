// review:unreviewed

import type { ListMyInvitationsResponse, User } from 'sdk';

export type MeUser = User;

export type Invitation = ListMyInvitationsResponse['results'][number];
