// review status:unreviewed

import { type ChannelEntityType, menuSections } from '../types.ts';

/**
 * The channel type `menuStructure` nests `channelType` under: a membership in a row that names its parent requires one
 * in that parent. Null for a type nested nowhere or under the organization, whose membership `organizationRoles` brings.
 */
export const menuParentType = (channelType: string): ChannelEntityType | null => {
  const parentType = menuSections.find((section) => section.nestedType === channelType)?.entityType;
  return parentType && parentType !== 'organization' ? parentType : null;
};

/** The channel types whose `menuParentType` is `channelType`: a membership in the parent ends theirs under it. */
export const menuNestedTypes = (channelType: string): ChannelEntityType[] =>
  menuSections.flatMap(({ nestedType }) => (nestedType && menuParentType(nestedType) === channelType ? [nestedType] : []));
