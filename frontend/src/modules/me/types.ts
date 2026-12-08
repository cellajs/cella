import type { GetUploadTokenData, ListMyInvitationsResponse, MembershipBase, User } from 'sdk';
import type { MenuSection } from 'shared';
import type { EnrichedChannel } from '~/modules/entities/types';

export type MeUser = User;

export type UserMenu = Record<MenuSection['entityType'], UserMenuItem[]>;

export type UserMenuItem = EnrichedChannel & { membership: MembershipBase; submenu?: UserMenuItem[] };

export type UploadTokenQuery = GetUploadTokenData['query'];

export type Invitation = ListMyInvitationsResponse['results'][number];
