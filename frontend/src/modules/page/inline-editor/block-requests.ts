// review:unreviewed

import { isRecord } from 'shared/utils/as-record';
import type { z } from 'zod';
import {
  type OpenedBlock,
  openResponseSchema,
  type SaveRequest,
  type SaveResponse,
  saveResponseSchema,
  type UndoResponse,
  undoResponseSchema,
} from '~/modules/page/inline-editor/doc-blocks';

async function post<TSchema extends z.ZodType>(action: 'open' | 'save' | 'undo', body: object, schema: TSchema): Promise<z.infer<TSchema>> {
  const response = await fetch(`/__docs-edit/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const answer: unknown = await response.json().catch(() => null);
  if (response.ok) return schema.parse(answer);
  throw new Error(isRecord(answer) && typeof answer.error === 'string' ? answer.error : `The dev server answered ${response.status}`);
}

/** `ref` is the `data-doc-block` value of the rendered block. */
export const openBlock = (ref: string): Promise<OpenedBlock> => post('open', { ref }, openResponseSchema);

/** Writes the edit to its source file, or answers the conflict when the same text changed there meanwhile. */
export const saveBlock = (request: SaveRequest): Promise<SaveResponse> => post('save', request, saveResponseSchema);

/** Puts back the text a save replaced; `version` is the one that save answered. */
export const undoSave = (version: string): Promise<UndoResponse> => post('undo', { version }, undoResponseSchema);
