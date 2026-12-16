// review:reviewed by:flipvanhaaren (2026-12-16, fa218607)

import i18n from 'i18next';
import { beforeAll, describe, expect, it } from 'vitest';
import { ApiError } from '~/lib/api';
import { getErrorInfo } from '~/lib/get-error-info';
import { locales } from '~/lib/i18n-locales';

// The real English texts: the resolver's job is picking among them.
beforeAll(async () => {
  await i18n.init({ lng: 'en', resources: locales, ns: ['c', 'error'], defaultNS: 'c' });
});

describe('getErrorInfo', () => {
  it("describes an app's own error type by its texts in `error.app.json`, ahead of the title and detail the server rendered", () => {
    const errorTexts = { ...i18n.getResourceBundle('en', 'error') };
    i18n.addResourceBundle('en', 'error', { quota_reached: 'Quota reached', 'quota_reached.text': 'This plan holds no more rows.' }, true, true);
    const error = new ApiError({ status: 429, type: 'quota_reached', title: 'Quotum bereikt', severity: 'warn', detail: 'Dit abonnement is vol.' });

    expect(getErrorInfo({ error })).toEqual({ title: 'Quota reached', message: 'This plan holds no more rows.' });
    i18n.removeResourceBundle('en', 'error');
    i18n.addResourceBundle('en', 'error', errorTexts);
  });

  it('describes an error about an entity type by its `resource_` texts here, never by the detail the server rendered in its language', () => {
    const error = new ApiError({
      status: 403,
      type: 'channel_archived',
      entityType: 'organization',
      severity: 'warn',
      detail: 'Dit is gearchiveerd.',
    });

    expect(getErrorInfo({ error })).toEqual({ title: 'Organization archived', message: 'Nothing in it changes, and nobody new joins it.' });
  });

  it("takes the server's title and detail for a type that has no text here, such as an app's own", () => {
    const error = new ApiError({ status: 409, type: 'seat_limit_reached', title: 'No seats left', detail: 'Ask an admin to add seats.' });

    expect(getErrorInfo({ error })).toEqual({ title: 'No seats left', message: 'Ask an admin to add seats.' });
  });
});
