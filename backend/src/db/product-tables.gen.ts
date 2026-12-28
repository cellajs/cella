// Written by `pnpm modules:write` from the files in `backend/src/modules`: never edit it.

import type { ProductEntityType } from 'shared';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { bundlesTable } from '#/modules/bundle/bundle-db';
import type { ResolvableTable } from '#/tables';

/** Product tables by type, as lazy getters; `tables.ts` resolves them into `entityTables`. */
export const productTables = {
  attachment: () => attachmentsTable,
  bundle: () => bundlesTable,
} satisfies Record<ProductEntityType, () => ResolvableTable>;
