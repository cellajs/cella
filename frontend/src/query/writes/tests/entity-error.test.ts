// review:unreviewed

import i18n from 'i18next';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '~/lib/api';
import { locales } from '~/lib/i18n-locales';
import { toaster } from '~/modules/common/toaster/toaster';
import { createEntityError } from '~/query/writes/entity-error';

vi.mock('~/modules/common/toaster/toaster', () => ({ toaster: { error: vi.fn() } }));

beforeAll(async () => {
  await i18n.init({ lng: 'en', resources: locales, ns: ['c', 'error'], defaultNS: 'c' });
});

beforeEach(() => vi.mocked(toaster.error).mockClear());

const handleError = createEntityError('attachment');
const title = 'Attachment could not be updated';

describe('createEntityError', () => {
  it('shows the reason the server gave for rejecting the request, in the words of an app type no key describes too', () => {
    handleError('update', new ApiError({ status: 403, type: 'forbidden', entityType: 'attachment', severity: 'warn' }));
    expect(toaster.error).toHaveBeenLastCalledWith(title, { description: 'You do not have access to it.' });

    const rejection = { status: 409, type: 'label_mode_locked', title: 'Mode is fixed', detail: 'A primary label keeps its mode.' } as const;
    handleError('update', new ApiError({ ...rejection, severity: 'warn' }));
    expect(toaster.error).toHaveBeenLastCalledWith(title, { description: 'A primary label keeps its mode.' });
  });
});
