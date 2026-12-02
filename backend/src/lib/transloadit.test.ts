import crypto from 'node:crypto';
import { appConfig } from 'shared';
import { uploadTemplates } from 'shared/transloadit-config';
import { uploadStorage } from 'shared/utils/upload-visibility';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { env } from '#/env';
import { assemblyOutcome, createBundleAssembly, importStepName, verifyNotificationSignature } from '#/lib/transloadit';
import { bundleNotifyUrl, bundleVolumeKey } from '#/modules/bundle/helpers/bundle-storage';
import { overrideConfig } from '../../tests/fixtures';

type Step = { use?: string | readonly string[]; robot?: string; format?: string };

/**
 * The format an exported step writes: an image resize re-encodes to its own `format`, or to the format of the image it
 * resizes. Null when the output can be the upload as sent (`:original`, a filter pass-through, any other robot).
 */
const reencodedFormat = (steps: Record<string, Step>, name: string): string | null => {
  const step = steps[name];
  if (name === ':original' || !step || step.robot !== '/image/resize') return null;
  if (step.format) return step.format;
  return typeof step.use === 'string' ? reencodedFormat(steps, step.use) : null;
};

const rasterFormat = /^(?:webp|png|jpg)$/;

describe('upload templates', () => {
  it('must not store an upload as sent (HTML, SVG) public via a public template', () => {
    for (const templateId of appConfig.uploadTemplateIds) {
      if (!uploadStorage(templateId).publicBucket) continue;
      const { steps, use } = uploadTemplates[templateId];
      for (const exported of use) {
        expect(reencodedFormat(steps, exported), `${templateId} exports ${exported}`).toMatch(rasterFormat);
      }
    }
  });

  it('tells a re-encoded image from an upload as sent (positive control)', () => {
    const steps: Record<string, Step> = {
      converted: { use: ':original', robot: '/image/resize', format: 'webp' },
      thumbnail: { use: 'converted', robot: '/image/resize' },
      images: { use: ':original', robot: '/file/filter' },
      resizedFilter: { use: 'images', robot: '/image/resize' },
    };
    expect(reencodedFormat(steps, 'thumbnail')).toBe('webp');
    expect(reencodedFormat(steps, ':original')).toBeNull();
    expect(reencodedFormat(steps, 'images')).toBeNull();
    expect(reencodedFormat(steps, 'resizedFilter')).toBeNull();
  });
});

// The mapping Transloadit was checked against with real Assemblies (phase 0 of the export plan): a change here breaks
// folders inside the zip, the counting of missing files, the private store or the notification.
describe('bundle volume Assembly', () => {
  let restore: () => void;
  beforeAll(() => {
    restore = overrideConfig(env, { TRANSLOADIT_KEY: 'test-transloadit-key', TRANSLOADIT_SECRET: 'test-transloadit-secret' });
  });
  afterAll(() => restore());

  const bundle = { id: 'b1', tenantId: 't1', organizationId: 'o1', createdBy: 'u1' };
  const input = {
    imports: [
      { url: 'https://bucket.example/a?X-Amz-Signature=1', path: 'Group A - Alice, Bob/essay.pdf' },
      { url: 'https://bucket.example/b?X-Amz-Signature=2', path: 'files/b.png' },
    ],
    textCount: 3,
    textBytes: 5000,
    notifyUrl: bundleNotifyUrl(bundle, 2, 'token-1'),
    storeKey: bundleVolumeKey(bundle, 2),
    archiveName: 'Export-2',
  };

  /** The form the create sends Transloadit, answered with a job. */
  const createdForm = async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          assembly_id: 'a1',
          assembly_ssl_url: 'https://api2.transloadit.com/assemblies/a1',
          tus_url: 'https://api2.transloadit.com/resumable/files/',
        }),
      ),
    );
    await createBundleAssembly(input);
    const form = vi.mocked(fetch).mock.calls.at(-1)?.[1]?.body;
    if (!(form instanceof FormData)) throw new Error('The create sends a form');
    return form;
  };

  it('imports each file in a step of its own that keeps its path and skips a file it cannot fetch or read', async () => {
    const params = JSON.parse(String((await createdForm()).get('params')));
    input.imports.forEach(({ url, path }, index) => {
      const step = params.steps[importStepName(index)];
      expect(step.robot).toBe('/http/import');
      expect(step.url).toBe(url);
      expect(step.user_meta).toEqual({ path });
      expect(step.output_meta).toBe(false);
      expect(step.ignore_errors).toEqual(expect.arrayContaining(['meta', 'import']));
      expect(step.import_on_errors).toEqual(['meta']);
    });
  });

  it('zips the uploads and the imports at their paths and stores the zip privately at its key', async () => {
    const { steps } = JSON.parse(String((await createdForm()).get('params')));
    expect(steps.zip.use.steps.sort()).toEqual([':original', importStepName(0), importStepName(1)].sort());
    expect(steps.zip.use.bundle_steps).toBe(true);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: Transloadit's own variable, as the params carry it
    expect(steps.zip.path).toBe('${file.user_meta.path}');
    expect(steps.exported).toMatchObject({ robot: '/s3/store', use: 'zip', credentials: appConfig.s3.privateBucketName, acl: 'private' });
    expect(steps.exported.path).toBe('/o1/u1/bundles/b1/volume-2.zip');
  });

  it('waits for the text entries, counts every file against its cap, and reports to the volume', async () => {
    const form = await createdForm();
    const params = JSON.parse(String(form.get('params')));
    expect(form.get('num_expected_upload_files')).toBe('3');
    expect(params.auth.max_number_of_files).toBe(input.imports.length + input.textCount);
    expect(params.auth.max_size).toBeGreaterThan(input.textBytes + Buffer.byteLength(String(form.get('params'))));
    const notifyUrl = new URL(params.notify_url);
    expect(notifyUrl.pathname.endsWith('/tenants/t1/organizations/o1/bundles:notify')).toBe(true);
    expect(Object.fromEntries(notifyUrl.searchParams)).toEqual({ bundleId: 'b1', volume: '2', token: 'token-1' });
    expect(params.notification_payload).toEqual(expect.arrayContaining(['without_params', 'without_results', 'without_uploads']));
    const digest = crypto
      .createHmac('sha384', 'test-transloadit-secret')
      .update(String(form.get('params')))
      .digest('hex');
    expect(form.get('signature')).toBe(`sha384:${digest}`);
  });

  it('reads a volume outcome from a status: the files missing are the import steps whose error it ignored', () => {
    const ignored = [{ step: 'f0002' }, { step: 'f0002' }, { step: 'zip' }];
    expect(assemblyOutcome({ ok: 'ASSEMBLY_COMPLETED', ignored_errors: ignored, ignored_error_count: 3 })).toEqual({
      kind: 'completed',
      filesMissing: 1,
    });
    expect(assemblyOutcome({ ok: 'ASSEMBLY_COMPLETED', error: 'MAX_SIZE_EXCEEDED' })).toEqual({ kind: 'failed', failure: 'packing_failed' });
    expect(assemblyOutcome({ ok: 'REQUEST_ABORTED' })).toEqual({ kind: 'failed', failure: 'upload_aborted' });
    expect(assemblyOutcome({ ok: 'ASSEMBLY_CANCELED' })).toEqual({ kind: 'failed', failure: 'canceled' });
    expect(assemblyOutcome({ ok: 'ASSEMBLY_EXECUTING' })).toEqual({ kind: 'running' });
  });
});

describe('Transloadit notification signature', () => {
  const secret = 'test-transloadit-secret';
  let restore: () => void;
  beforeAll(() => {
    restore = overrideConfig(env, { TRANSLOADIT_KEY: 'test-transloadit-key', TRANSLOADIT_SECRET: secret });
  });
  afterAll(() => restore());

  const field = JSON.stringify({ ok: 'ASSEMBLY_COMPLETED', assembly_id: 'a1' });
  const sha1 = crypto.createHmac('sha1', secret).update(field).digest('hex');

  it('must not accept a notification signed with another secret, over other text, or with a cut signature', () => {
    const forged = crypto.createHmac('sha1', 'guessed-secret').update(field).digest('hex');
    expect(verifyNotificationSignature(field, forged)).toBe(false);
    expect(verifyNotificationSignature(field.replace('a1', 'a2'), sha1)).toBe(false);
    expect(verifyNotificationSignature(field, sha1.slice(0, 20))).toBe(false);
    expect(verifyNotificationSignature(field, '')).toBe(false);
    expect(verifyNotificationSignature(field, `sha384:${sha1}`)).toBe(false);
    // Positive controls: Transloadit's bare HMAC-SHA1 hex, and the prefixed forms.
    expect(verifyNotificationSignature(field, sha1)).toBe(true);
    expect(verifyNotificationSignature(field, `sha1:${sha1}`)).toBe(true);
    expect(verifyNotificationSignature(field, `sha384:${crypto.createHmac('sha384', secret).update(field).digest('hex')}`)).toBe(true);
  });

  it('must not accept any notification while Transloadit is not configured', () => {
    const configured = overrideConfig(env, { TRANSLOADIT_SECRET: undefined });
    expect(verifyNotificationSignature(field, sha1)).toBe(false);
    configured();
  });
});
