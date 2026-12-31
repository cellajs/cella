// review:unreviewed

import { useSheeter } from '~/modules/common/sheeter/sheeter-store';

/** The row id of the open sheet whose id is `idPrefix` and that row's id: its table marks the row as current. */
export const useSheetRowId = (idPrefix: string) =>
  useSheeter((state) => {
    const sheet = state.sheets.find(({ id, open }) => open && id.startsWith(idPrefix));
    return sheet ? sheet.id.slice(idPrefix.length) : null;
  });
