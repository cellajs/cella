// review:unreviewed

import { appConfig, type ChannelEntityType, entityIdColumnKey, type MenuSection, recordFromKeys } from 'shared';
import type { UserMenuItem } from '~/modules/navigation/types';

function buildInitialMenu<const T extends readonly { entityType: ChannelEntityType }[]>(
  structure: T,
): { [K in T[number]['entityType']]: UserMenuItem[] } {
  return recordFromKeys(
    structure.map(({ entityType }) => entityType),
    (): UserMenuItem[] => [],
  );
}

const baseMenu = buildInitialMenu(appConfig.menuStructure);

const parentIdFieldIn = (section: MenuSection) => section.parentIdField ?? entityIdColumnKey(section.entityType);

/** Null for a field the membership leaves empty or lacks: `parentIdField` may name a column only an app's memberships have. */
const parentIdIn = (membership: UserMenuItem['membership'], field: string) => {
  const value: unknown = Reflect.get(membership, field);
  return typeof value === 'string' && value ? value : null;
};

export function buildMenu(byType: Map<MenuSection['entityType'] | MenuSection['nestedType'], UserMenuItem[]>, menuStructure: MenuSection[]) {
  const menu = { ...baseMenu };

  // A channel type nested under a parent may have a section of its own too, for the memberships filed under no parent the member holds
  const nestingOf = new Map<string, { parentIdField: string; parentIds: Set<string> }>();
  for (const section of menuStructure) {
    if (!section.nestedType) continue;
    const parentIds = new Set((byType.get(section.entityType) ?? []).map((item) => item.id));
    nestingOf.set(section.nestedType, { parentIdField: parentIdFieldIn(section), parentIds });
  }

  for (const section of menuStructure) {
    const items = byType.get(section.entityType) ?? [];

    // Even a hidden row, which shows no submenu, gets its sub-items: unseen badge counts read them.
    if (!section.nestedType) {
      const nesting = nestingOf.get(section.entityType);
      const filed = (item: UserMenuItem) => {
        if (!nesting) return false;
        const parentId = parentIdIn(item.membership, nesting.parentIdField);
        return !!parentId && nesting.parentIds.has(parentId);
      };
      menu[section.entityType] = items.filter((item) => !filed(item)).map((item) => ({ ...item, submenu: [] }));
      continue;
    }

    const subitems = byType.get(section.nestedType) ?? [];
    const parentIdField = parentIdFieldIn(section);

    const subitemsByParent = new Map<string, UserMenuItem[]>();
    for (const subitem of subitems) {
      const parentId = parentIdIn(subitem.membership, parentIdField);
      if (!parentId) continue;
      const siblings = subitemsByParent.get(parentId);
      if (siblings) siblings.push(subitem);
      else subitemsByParent.set(parentId, [subitem]);
    }

    menu[section.entityType] = items.map((item) => ({ ...item, submenu: subitemsByParent.get(item.id) ?? [] }));
  }

  return menu;
}
