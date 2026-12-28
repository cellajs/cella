// review:unreviewed

import { mockPastIsoDate, withFakerSeed } from '#/mocks';

/** The stx of an update that changes `name`. */
export const mockStxBase = () => withFakerSeed('stx-base:default', () => ({ fieldTimestamps: { name: Date.parse(mockPastIsoDate()) } }));

/** The stx of one test write: `fields` edited now. */
export const mockStxFor = (...fields: string[]) => ({ fieldTimestamps: Object.fromEntries(fields.map((field) => [field, Date.now()])) });
