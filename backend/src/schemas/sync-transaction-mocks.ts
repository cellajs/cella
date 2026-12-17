// review:unreviewed

import { generateId } from 'shared/utils/entity-id';
import { generateServerHLC } from '#/core/stx/hlc';
import { mockUuid, withFakerSeed } from '#/mocks';

export const mockStxBase = (key = 'stx-base:default') =>
  withFakerSeed(key, () => ({ mutationId: mockUuid(), sourceId: mockUuid(), fieldTimestamps: {} }));

/** The stx of one test write: a fresh mutation id and an HLC timestamp per changed field, none for a create or a delete. */
export const mockStxFor = (...fields: string[]) => ({
  ...mockStxBase(`stx:${generateId()}`),
  fieldTimestamps: Object.fromEntries(fields.map((field) => [field, generateServerHLC('test-client')])),
});
