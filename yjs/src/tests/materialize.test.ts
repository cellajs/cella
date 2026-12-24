// review:unreviewed

import { appConfig } from 'shared';
import { inlineTextFromBlock, parseBlocks } from 'shared/documents/text-from-block';
import { buildYjsSeed } from 'shared/documents/yjs-seed';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { postMaterialize, stateToBlocksJsonOrNull } from '../collab/materialize';
import { mockDocKey } from './helpers';

const seedState = (description: string | null) =>
  buildYjsSeed({ entityType: 'attachment', entityId: '00000000-0000-7000-8000-000000005eed' }, description).state;

const ctx = mockDocKey();
const editedAt = '2026-12-01T10:00:00.000Z';

const description = JSON.stringify([
  { id: 'b1', type: 'paragraph', props: {}, content: [{ type: 'text', text: 'hello', styles: {} }], children: [] },
]);
const state = seedState(description);

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('postMaterialize', () => {
  it("sends the relay secret only to the backend's internal listener, never the public API", async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200 });

    const result = await postMaterialize(ctx, ['user-1'], '[]', [41], editedAt);

    expect(result).toBe('ok');
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`http://localhost:${appConfig.services.backend.internalPort}/internal/yjs/materialize`);
    expect(String(url).startsWith(appConfig.apiUrl)).toBe(false);
    expect(init.headers['x-yjs-relay-secret']).toBe('test-yjs-relay-secret-for-unit-tests');
    expect(init.headers).not.toHaveProperty('x-yjs-secret');
    expect(JSON.parse(init.body)).toMatchObject({
      entityType: ctx.entityType,
      entityId: ctx.entityId,
      organizationId: ctx.organizationId,
      editors: ['user-1'],
      outsideWriteIds: [41],
      editedAt,
    });
  });

  it('tells a document the entity rejects as it stands from a rejection that can pass: 413, or a 400 that states the depth', async () => {
    const responses: [number, unknown, string][] = [
      [413, { type: 'body_too_large' }, 'too-large'],
      // A proxy in front of the listener returns its own 413, with no problem body.
      [413, null, 'too-large'],
      [400, { type: 'nested_too_deep' }, 'too-deep'],
      // Another rejected body, an editor who lost access, an outside write the merge lacks, an outage.
      [400, { type: 'invalid_request' }, 'retry'],
      [400, null, 'retry'],
      [401, { type: 'unauthorized' }, 'retry'],
      [403, { type: 'forbidden' }, 'retry'],
      [404, { type: 'not_found' }, 'retry'],
      [409, { type: 'field_conflict' }, 'retry'],
      [429, { type: 'too_many_requests' }, 'retry'],
      [503, null, 'retry'],
    ];
    for (const [status, body, result] of responses) {
      fetchMock.mockResolvedValueOnce({ ok: false, status, json: async () => body ?? Promise.reject(new SyntaxError('not JSON')) });
      expect(await postMaterialize(ctx, ['user-1'], '[]', [], editedAt), `${status} ${JSON.stringify(body)}`).toBe(result);
    }
  });

  it('classifies 410 as gone: the entity no longer exists, so its log has nowhere to go', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 410 });
    expect(await postMaterialize(ctx, ['user-1'], '[]', [], editedAt)).toBe('gone');
  });

  it('classifies network errors as retry', async () => {
    fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    expect(await postMaterialize(ctx, ['user-1'], '[]', [], editedAt)).toBe('retry');
  });
});

describe('stateToBlocksJsonOrNull', () => {
  it('converts a seeded state back to the stored blocks and returns null for garbage', () => {
    expect(inlineTextFromBlock(parseBlocks(stateToBlocksJsonOrNull(state, ctx))?.[0])).toBe('hello');
    expect(stateToBlocksJsonOrNull(new Uint8Array([255, 1, 2]), ctx)).toBeNull();
  });
});
