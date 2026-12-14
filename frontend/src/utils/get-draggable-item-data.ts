// review:reviewed by:flipvanhaaren (2026-12-12, 24edca99)

import type { EntityType } from 'shared';

// biome-ignore lint/style/useConsistentTypeDefinitions: an interface has no index signature, which pragmatic-drag-and-drop's data records ask for
export type DraggableItemData<T, D extends string> = { type: D; item: T; itemType: EntityType; dragItem: true; displayOrder: number };

export const getDraggableItemData = <T, D extends string>(item: T, itemOrder: number, type: D, itemType: EntityType): DraggableItemData<T, D> => {
  return { dragItem: true, item, displayOrder: itemOrder, type, itemType };
};
