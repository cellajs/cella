// review:unreviewed

/// <reference types="vite/client" />

import { appConfig } from 'shared';
import { objectKeys } from 'shared/utils/object-keys';
import { describe, expect, it } from 'vitest';
import { getEmailTemplates } from '#/lib/module';
import '#/modules.app'; // composition root: registers every module's email templates
import enBackend from '../../../shared/locales/en/backend.json';
import { emailI18n } from '../../emails/email-i18n';
import { emailFrame } from '../../emails/frame';
import { emailPreviewList, previewPath, previewRequestDetails } from '../../emails/preview-fixtures';
import { render } from '../../emails/renderer/render';
import { accountSecurityEmail } from '../../emails/templates/account-security';
import type { AnyEmailTemplateDef } from '../../emails/types';

// English is the source of truth for email.* keys.
const enEmailKeys = objectKeys(enBackend).filter((key) => key.startsWith('email.'));

/** A missing translation is fine as long as the fallback produces real text, not a raw key. */
describe('email translation fallback', () => {
  for (const lng of appConfig.languageCodes) {
    it(`all email keys resolve to text in ${lng}`, () => {
      const broken: string[] = [];

      for (const key of enEmailKeys) {
        const result: string = emailI18n.t(`backend:${key}`, { lng });
        // i18next returns the key itself when it cannot resolve it.
        if (result === key || result === `backend:${key}`) {
          broken.push(key);
        }
      }

      expect(broken, `Keys that failed to resolve in ${lng}:\n${broken.join('\n')}`).toEqual([]);
    });
  }
});

/** Catches broken components, runtime errors, and keys missing from every language. */
describe('email template rendering', () => {
  for (const preview of emailPreviewList()) {
    const def = preview.template;
    const { statics, recipient } = preview.data;
    const name = previewPath(preview);
    for (const lng of appConfig.languageCodes) {
      it(`${name} renders without error in ${lng}`, async () => {
        const translated = def.translate(lng, statics);
        const html = await render(def.component({ ...translated, ...recipient, frame: emailFrame(def, statics, lng, previewRequestDetails) }));
        expect(html).toBeTruthy();
        expect(html.length).toBeGreaterThan(100);
      });

      it(`${name} contains no raw translation keys in ${lng}`, async () => {
        const translated = def.translate(lng, statics);
        const html = await render(def.component({ ...translated, ...recipient, frame: emailFrame(def, statics, lng, previewRequestDetails) }));
        // i18next returns the key minus its namespace for a key it cannot resolve.
        const rawKeyPattern = /\bemail\.[a-z0-9_]+(?:\.[a-z0-9_]+)+\b/;
        expect(html).not.toMatch(rawKeyPattern);
      });
    }
  }
});

// A template no module lists in `emails` has no preview; this check finds templates by their `emails/` folders.
describe('email registry', () => {
  it('holds every template in an emails folder, and no other', () => {
    const files = import.meta.glob<Record<string, unknown>>(['../../emails/templates/*.tsx', '../../src/modules/*/emails/*.tsx'], { eager: true });
    const templates = Object.values(files)
      .flatMap((exports) => Object.values(exports))
      .filter((value): value is AnyEmailTemplateDef => typeof value === 'object' && value !== null && 'translate' in value);
    expect(templates.map((template) => template.name).sort()).toEqual([...getEmailTemplates().keys()].sort());
  });
});

/** Details reach these emails from request data, and the body renders as HTML. */
describe('account security email escapes its details', () => {
  const hostile = '<a href="https://evil.test">click</a>';

  it('renders markup in a detail as text, never as a link', async () => {
    const details = { organizationId: 'abc123', userEmail: hostile };
    const statics = { name: 'Emily', type: 'tenant-created', details } as const;
    const translated = accountSecurityEmail.translate('en', statics);
    const html = await render(accountSecurityEmail.component({ ...translated, frame: { lang: 'en', supportText: 'Support' } }));

    expect(html).not.toContain('<a href="https://evil.test"');
    expect(html).toContain('&lt;a href');
    // Markup that belongs to the translation itself survives.
    expect(html).toContain('<strong>');
  });

  it('states the added institution account in the header, escaped', async () => {
    const statics = { name: 'Emily', type: 'identity-added', details: { provider: 'R&D <Lab>' } } as const;
    expect(accountSecurityEmail.translate('en', statics)).toMatchObject({ headerHtml: 'R&amp;D &lt;Lab&gt; account added' });
  });

  it('ends a new sign-in email with a working link to the account', async () => {
    const translated = accountSecurityEmail.translate('en', { name: 'Emily', type: 'new-sign-in', details: { authMethod: 'Passkey' } });
    const html = await render(accountSecurityEmail.component({ ...translated, frame: { lang: 'en', supportText: 'Support' } }));

    expect(html).toContain(`href="${appConfig.frontendUrl}/account"`);
  });
});
