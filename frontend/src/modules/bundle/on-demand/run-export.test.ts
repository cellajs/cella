// review:unreviewed

import '~/query/tests/query-client-env';
import type { BundleEntry } from 'shared/bundle/entries';
import type { BundleManifestContent } from 'shared/bundle/manifest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, NetworkError } from '~/lib/api';
import type { ExportLevel } from '~/modules/bundle/types';

const events: string[] = [];
const failingPaths = new Set<string>();
/** Paths whose first upload sends every byte and then never hears back. */
const silentPaths = new Set<string>();
let onUploadStart: ((path: string) => void) | null = null;
let startsRefused = 0;

interface FakeOptions {
  metadata: { path: string };
  uploadUrl?: string;
  onSuccess: () => void;
  onError: (error: Error) => void;
  onProgress?: (sent: number, total: number) => void;
  onUploadUrlAvailable?: () => void;
}
const uploads: { path: string; uploadUrl?: string; url: string | null }[] = [];

const sdk = vi.hoisted(() => ({
  createBundle: vi.fn(),
  startBundleVolume: vi.fn(),
  batchDeleteBundles: vi.fn(),
}));

vi.mock('~/query/query-client', async () => ({ queryClient: new (await import('@tanstack/react-query')).QueryClient() }));
vi.mock('~/utils/download-file', () => ({ downloadFile: vi.fn() }));
vi.mock('~/lib/monitoring', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/lib/monitoring')>()),
  captureHandledError: vi.fn(),
}));
vi.mock('sdk', async (importOriginal) => ({ ...(await importOriginal<typeof import('sdk')>()), ...sdk }));

// The packer's tus endpoint: an upload succeeds on the next tick, fails for a path the test names, or goes silent once
vi.mock('tus-js-client', () => ({
  defaultOptions: {},
  Upload: class {
    url: string | null = null;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private readonly options: FakeOptions;
    constructor(_file: Blob, options: FakeOptions) {
      this.options = options;
    }
    start() {
      const { path } = this.options.metadata;
      const resumed = !!this.options.uploadUrl;
      this.url = this.options.uploadUrl ?? `https://api2.transloadit.com/resumable/files/${uploads.length + 1}`;
      uploads.push({ path, uploadUrl: this.options.uploadUrl, url: this.url });
      this.options.onUploadUrlAvailable?.();
      events.push(`upload:${path}`);
      if (silentPaths.has(path) && !resumed) {
        this.options.onProgress?.(10, 10);
        onUploadStart?.(path);
        return;
      }
      this.timer = setTimeout(() => {
        if (failingPaths.has(path)) return this.options.onError(new Error('tus refused'));
        events.push(`uploaded:${path}`);
        this.options.onSuccess();
      });
      onUploadStart?.(path);
    }
    async abort() {
      clearTimeout(this.timer);
    }
  },
}));

const { runExport } = await import('~/modules/bundle/on-demand/run-export');

const options = (level: ExportLevel, signal = new AbortController().signal) => ({ level, signal, onProgress: () => {} });

const scope = { tenantId: 't', organizationId: 'o', entityType: 'organization' as const, id: 'o', name: 'Acme' };
const content: BundleManifestContent = {
  createdAt: '2026-11-30T10:00:00.000Z',
  scope: { entityType: 'organization', id: 'o', name: 'Acme' },
  channels: [],
  people: [],
  sections: [],
  typesLeftOut: [],
};

/** Two folders whose files together exceed one volume's byte cap: the plan gives each folder its own volume. */
const twoVolumes: BundleEntry[] = [
  { path: 'a/doc.md', text: '# a' },
  { path: 'a/file.pdf', attachmentId: '019a0000-0000-7000-8000-00000000000a', bytes: 3_000_000_000 },
  { path: 'b/doc.md', text: '# b' },
  { path: 'b/file.pdf', attachmentId: '019a0000-0000-7000-8000-00000000000b', bytes: 3_000_000_000 },
];
const oneVolume = twoVolumes.slice(0, 2);

const definition = (entries: BundleEntry[]) => ({
  name: 'Acme export',
  scope,
  entries: async function* () {
    yield* entries;
    return content;
  },
});

const row = (id: string, volumeCount: number, status = 'building') => ({
  id,
  entityType: 'bundle',
  tenantId: 't',
  organizationId: 'o',
  name: 'Acme export',
  status,
  volumes: Array.from({ length: volumeCount }, () => ({ status: 'pending' })),
});

const defaultCreate = async ({ body }: { body: { id: string; volumeCount: number } }) => {
  events.push('create');
  return row(body.id, body.volumeCount);
};
const defaultStart = async ({ path, body }: { path: { bundleId: string }; body: { volume: number } }) => {
  events.push(`start:${body.volume}`);
  if (body.volume === 2 && startsRefused-- > 0) {
    throw Object.assign(new ApiError({ status: 409, type: 'bundle_status' }), { reason: 'starting' });
  }
  return {
    tusUrl: 'https://api2.transloadit.com/resumable/files/',
    assemblyUrl: `https://api2.transloadit.com/assemblies/${body.volume}`,
    bundle: row(path.bundleId, 2, 'building'),
  };
};

sdk.createBundle.mockImplementation(defaultCreate);
sdk.startBundleVolume.mockImplementation(defaultStart);
sdk.batchDeleteBundles.mockImplementation(async ({ body }: { body: { ids: string[] } }) => {
  events.push(`delete:${body.ids.join(',')}`);
  return { data: [], refusedIds: body.ids };
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
const deletes = () => events.filter((event) => event.startsWith('delete:'));

afterEach(() => {
  events.length = 0;
  uploads.length = 0;
  failingPaths.clear();
  silentPaths.clear();
  onUploadStart = null;
  startsRefused = 0;
  vi.useRealTimers();
  sdk.createBundle.mockImplementation(defaultCreate);
  sdk.startBundleVolume.mockImplementation(defaultStart);
  vi.clearAllMocks();
});

// The packer and the server depend on the order of the calls `runExport` makes.
describe('runExport', () => {
  it('zips an export without files in the browser and calls no server route', async () => {
    const outcome = await runExport(definition([{ path: 'notes/a.md', text: 'a' }]), options('documents'));

    expect(outcome).toMatchObject({ kind: 'saved' });
    expect(events).toEqual([]);
  });

  it('asks a definition for data alone, and for no files, at the data level', async () => {
    const asked: object[] = [];
    const dataOnly = {
      ...definition([{ path: 'data/a.jsonl', text: '{}\n' }]),
      entries: async function* (options: object) {
        asked.push(options);
        yield { path: 'data/a.jsonl', text: '{}\n' };
        return content;
      },
    };
    const outcome = await runExport(dataOnly, options('data'));

    expect(asked).toMatchObject([{ level: 'data' }]);
    expect(outcome).toMatchObject({ kind: 'saved' });
    expect(events).toEqual([]);
  });

  it('refuses a file entry of a run asked without files, and stores nothing', async () => {
    const outcome = await runExport(definition(oneVolume), options('documents'));

    expect(outcome).toEqual({ kind: 'refused', refusal: { source: 'zip', reason: 'file_entry', path: 'a/file.pdf' } });
    expect(events).toEqual([]);
  });

  it('starts volumes one after another, each once every text entry of the one before is in, and retries a start that is starting', async () => {
    startsRefused = 1;
    const outcome = await runExport(definition(twoVolumes), options('files'));

    expect(outcome).toMatchObject({ kind: 'handed_over', bundle: { status: 'building' } });
    expect(events[0]).toBe('create');
    expect(events.filter((event) => event.startsWith('start:'))).toEqual(['start:1', 'start:2', 'start:2']);
    const startOfSecond = events.indexOf('start:2');
    for (const path of ['manifest.json', 'data/files.jsonl', 'a/doc.md']) expect(events.indexOf(`uploaded:${path}`)).toBeLessThan(startOfSecond);
    expect(events.indexOf('upload:b/doc.md')).toBeGreaterThan(events.lastIndexOf('start:2'));
    expect(deletes()).toEqual([]);
  });

  it('sends a start again whose answer never came, and the run goes on', async () => {
    sdk.startBundleVolume.mockImplementationOnce(async () => {
      events.push('start:1');
      throw new NetworkError('Failed to fetch: the API is unreachable');
    });
    const outcome = await runExport(definition(oneVolume), options('files'));

    expect(outcome.kind).toBe('handed_over');
    expect(events.filter((event) => event.startsWith('start:'))).toEqual(['start:1', 'start:1']);
    expect(deletes()).toEqual([]);
  });

  it('resumes an upload whose bytes all went out but whose answer never came, so the packer counts one upload per entry', async () => {
    vi.useFakeTimers();
    silentPaths.add('manifest.json');
    const run = runExport(definition(oneVolume), options('files'));
    // Waiting for an answer after the last byte does not count as a stall
    await vi.advanceTimersByTimeAsync(60_000);
    expect(uploads.filter(({ path }) => path === 'manifest.json')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(90_000);

    expect((await run).kind).toBe('handed_over');
    const [first, again] = uploads.filter(({ path }) => path === 'manifest.json');
    expect(again?.uploadUrl).toBe(first?.url);
  });

  it('deletes the bundle when an upload fails, and starts no later volume', async () => {
    failingPaths.add('a/doc.md');
    await expect(runExport(definition(twoVolumes), options('files'))).rejects.toMatchObject({ name: 'TextUploadError', path: 'a/doc.md' });
    await settle();

    expect(events).not.toContain('start:2');
    expect(deletes()).toHaveLength(1);
  });

  it('deletes the bundle when the signal aborts during an upload', async () => {
    const controller = new AbortController();
    onUploadStart = () => controller.abort();
    await expect(runExport(definition(twoVolumes), options('files', controller.signal))).rejects.toMatchObject({ name: 'AbortError' });
    await settle();

    expect(events).not.toContain('start:2');
    expect(deletes()).toHaveLength(1);
  });

  it('deletes by id a bundle whose create answer was lost, which the server may hold', async () => {
    sdk.createBundle.mockImplementationOnce(async ({ body }: { body: { id: string } }) => {
      events.push(`create:${body.id}`);
      throw new NetworkError('Failed to fetch: the API is unreachable');
    });
    await expect(runExport(definition(oneVolume), options('files'))).rejects.toBeInstanceOf(NetworkError);
    await settle();

    const createdId = events[0].slice('create:'.length);
    expect(deletes()).toEqual([`delete:${createdId}`]);
  });

  it('sends no text to an upload target outside Transloadit', async () => {
    sdk.startBundleVolume.mockImplementationOnce(async ({ path }: { path: { bundleId: string } }) => ({
      tusUrl: 'https://tus.example.com/files/',
      assemblyUrl: 'https://api2.transloadit.com/assemblies/1',
      bundle: row(path.bundleId, 1, 'building'),
    }));
    await expect(runExport(definition(oneVolume), options('files'))).rejects.toMatchObject({ name: 'TextUploadError' });
    await settle();

    expect(events.filter((event) => event.startsWith('upload:'))).toEqual([]);
    expect(deletes()).toHaveLength(1);
  });
});
