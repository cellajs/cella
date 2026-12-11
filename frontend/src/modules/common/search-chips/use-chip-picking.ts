// review status:unreviewed

import { useState } from 'react';
import type { SearchChip, SearchOption, SearchOptionGroup } from '~/modules/common/search-chips/types';

/** Tracks which filter chip is pressed to change its value. */
export function useChipPicking(chips: SearchChip[], groups: SearchOptionGroup[]) {
  const [pickingKey, setPickingKey] = useState<string | null>(null);

  const groupOf = (chip?: SearchChip) => groups.find((group) => group.key === chip?.group);
  const pickingChip = chips.find((chip) => chip.key === pickingKey);

  // A reset or the back button can remove the chip while it is being picked
  if (pickingKey && !pickingChip) setPickingKey(null);

  return {
    pickingKey,
    setPickingKey,
    pickingChip,
    pickingGroup: groupOf(pickingChip),
    hasAlternatives: (chip: SearchChip) => !!groupOf(chip)?.options.some((option) => !option.isSelected),
    applyOption: (group: SearchOptionGroup, option: SearchOption) => {
      if (group.onReplace && pickingChip?.value) group.onReplace(pickingChip.value, option.value);
      else group.onToggle(option.value);
    },
  };
}
