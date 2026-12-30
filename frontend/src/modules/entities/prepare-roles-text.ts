// review:unreviewed

import i18n from 'i18next';
import { type ChannelEntityType, hierarchy } from 'shared';
import { lowercaseLabel } from 'shared/i18n-text';
import { formatList } from '~/utils/format-list';

/** The roles invited at once to a draft of this channel type, as a lowercase list. */
export const prepareRolesText = (channelType: ChannelEntityType) =>
  formatList(hierarchy.getPrepareRoles(channelType).map((role) => lowercaseLabel(i18n.t(`c:${role}`, { count: 2 }), i18n.language)));
