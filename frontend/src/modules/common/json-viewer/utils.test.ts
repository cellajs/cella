// review status:unreviewed

import { describe, expect, it } from 'vitest';
import { describeNode } from '~/modules/common/json-viewer/utils';

describe('describeNode, array schema', () => {
  it('keeps the items of a list whose item is a union', () => {
    const union = {
      anyOf: [
        { type: 'object', properties: { id: { type: 'string' } } },
        { type: 'object', properties: { deletedAt: { type: 'string' } } },
      ],
    };

    const { entries, isExpandable } = describeNode({ type: 'array', items: union }, 'schema', false, true);

    expect(entries).toEqual([['items', union]]);
    expect(isExpandable).toBe(true);
  });
});
