import { appConfig } from 'shared';
import { buildYjsSeed } from 'shared/documents/yjs-seed';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { postMaterialize, stateToBlocksJsonOrNull } from '../sync/materialize';
import { mockScope } from './helpers';

/** A seed's state, for tests that need a document's first state and not its generation. */
const seedState = (description: string | null) =>
  buildYjsSeed({ entityType: 'attachment', entityId: '00000000-0000-7000-8000-000000005eed' }, description).state;

const ctx = mockScope();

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

    const result = await postMaterialize(ctx, ['user-1'], '[]', [41]);

    expect(result).toBe('ok');
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`http://localhost:${appConfig.services.backend.internalPort}/internal/yjs/materialize`);
    expect(String(url).startsWith(appConfig.backendUrl)).toBe(false);
    expect(init.headers['x-yjs-relay-secret']).toBe('test-yjs-relay-secret-for-unit-tests');
    expect(init.headers).not.toHaveProperty('x-yjs-secret');
    expect(JSON.parse(init.body)).toMatchObject({
      entityType: ctx.entityType,
      entityId: ctx.entityId,
      tenantId: ctx.tenantId,
      editors: ['user-1'],
      serverRowIds: [41],
    });
  });

  it('tells a document the entity refuses as it stands from a refusal that can pass: 413, or a 400 that names the depth', async () => {
    const answers: [number, unknown, string][] = [
      [413, { type: 'body_too_large' }, 'too-large'],
      // A proxy in front of the listener answers its own 413, with no problem body.
      [413, null, 'too-large'],
      [400, { type: 'nested_too_deep' }, 'too-deep'],
      // A body the route rejects for another reason, an editor who lost access, an outside write the merge lacks, an outage.
      [400, { type: 'invalid_request' }, 'retry'],
      [400, null, 'retry'],
      [401, { type: 'unauthorized' }, 'retry'],
      [403, { type: 'forbidden' }, 'retry'],
      [404, { type: 'not_found' }, 'retry'],
      [409, { type: 'field_conflict' }, 'retry'],
      [429, { type: 'too_many_requests' }, 'retry'],
      [503, null, 'retry'],
    ];
    for (const [status, body, result] of answers) {
      fetchMock.mockResolvedValueOnce({ ok: false, status, json: async () => body ?? Promise.reject(new SyntaxError('not JSON')) });
      expect(await postMaterialize(ctx, ['user-1'], '[]', []), `${status} ${JSON.stringify(body)}`).toBe(result);
    }
  });

  it('classifies 410 as gone: the entity no longer exists, so its log has nowhere to go', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 410 });
    expect(await postMaterialize(ctx, ['user-1'], '[]', [])).toBe('gone');
  });

  it('classifies network errors as retry', async () => {
    fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    expect(await postMaterialize(ctx, ['user-1'], '[]', [])).toBe('retry');
  });
});

describe('stateToBlocksJsonOrNull', () => {
  it('converts a seeded state back to the stored blocks and returns null for garbage', () => {
    const blocks = JSON.parse(stateToBlocksJsonOrNull(state, ctx)!) as { content: { text: string }[] }[];
    expect(blocks[0].content[0].text).toBe('hello');
    expect(stateToBlocksJsonOrNull(new Uint8Array([255, 1, 2]), ctx)).toBeNull();
  });
});
