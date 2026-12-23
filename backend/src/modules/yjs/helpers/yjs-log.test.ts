// review:unreviewed

import { randomUUID } from 'node:crypto';
import { appConfig, type YjsDocKey } from 'shared';
import { describe, expect, it } from 'vitest';
import { decodeLogNotice, encodeLogNotice, type LogNotice, yjsLogNoticeMaxIds } from '#/modules/yjs/helpers/yjs-log';

describe('log notices', () => {
  const key = { organizationId: randomUUID(), entityType: 'attachment', entityId: randomUUID() } satisfies YjsDocKey;

  it('round-trip appended rows and a retirement, as keys only', () => {
    const notices: LogNotice[] = [
      { ...key, logIds: [42] },
      { ...key, logIds: [43, 41, 44] },
      { ...key, retired: true },
    ];
    for (const notice of notices) expect(decodeLogNotice(encodeLogNotice(notice))).toEqual(notice);
    expect(JSON.parse(encodeLogNotice({ ...key, logIds: [42] }))).toEqual({ o: key.organizationId, e: key.entityType, i: key.entityId, ids: [42] });
    expect(JSON.parse(encodeLogNotice({ ...key, retired: true }))).toEqual({
      o: key.organizationId,
      e: key.entityType,
      i: key.entityId,
      retired: true,
    });
  });

  it('stays far below the 8,000-byte limit on a notice, at the longest keys', () => {
    const entityType = appConfig.productEntityTypes.reduce((longest, type) => (type.length > longest.length ? type : longest));
    const longestKey = { organizationId: randomUUID(), entityType, entityId: randomUUID() };
    expect(Buffer.byteLength(encodeLogNotice({ ...longestKey, logIds: [Number.MAX_SAFE_INTEGER] }))).toBeLessThan(250);
    const fullest = { ...longestKey, logIds: Array.from({ length: yjsLogNoticeMaxIds }, (_, n) => Number.MAX_SAFE_INTEGER - n) };
    expect(Buffer.byteLength(encodeLogNotice(fullest))).toBeLessThan(8000);
  });

  it('must not throw on a payload it did not write: anything else decodes to null', () => {
    const { organizationId: o, entityType: e, entityId: i } = key;
    const payloads = [
      '',
      'not json',
      'null',
      '42',
      '"text"',
      '[]',
      '{}',
      JSON.stringify({ e, i, ids: [1] }),
      JSON.stringify({ o: '', e, i, ids: [1] }),
      JSON.stringify({ o: 7, e, i, ids: [1] }),
      JSON.stringify({ o, e, i }),
      JSON.stringify({ o, e, i, id: 1 }),
      JSON.stringify({ o, e, i, ids: [0] }),
      JSON.stringify({ o, e, i, ids: [-1] }),
      JSON.stringify({ o, e, i, ids: [1.5] }),
      JSON.stringify({ o, e, i, ids: ['1'] }),
      JSON.stringify({ o, e, i, ids: [2 ** 53] }),
      JSON.stringify({ o, e, i, retired: 'true' }),
      JSON.stringify({ o, e, i, ids: [] }),
      JSON.stringify({ o, e, i, ids: [1, 0] }),
      JSON.stringify({ o, e, i, ids: [1, '2'] }),
      JSON.stringify({ o, e, i, ids: 2 }),
    ];
    for (const payload of payloads) expect(decodeLogNotice(payload), payload).toBeNull();
  });
});
