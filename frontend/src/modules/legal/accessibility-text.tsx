// review status:unreviewed

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig, isAuthMethodEnabled } from 'shared';
import { enabledOAuthProviders } from '~/modules/auth/oauth-method';
import { accessibilityReview } from '~/modules/legal/legal-config.app';
import { SupportEmailLink } from '~/modules/legal/legal-contact';
import { LegalSection } from '~/modules/legal/legal-section';

/** Joins items as prose: "a, b or c". */
const listed = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} or ${items.at(-1)}` : (items[0] ?? ''));

/** `listed` for elements: each language name carries its own `lang`, so a screen reader pronounces it right. */
const orNodes = (items: ReactNode[]) => items.flatMap((item, index) => (index === 0 ? [item] : [index === items.length - 1 ? ' or ' : ', ', item]));

/** A `YYYY-MM-DD` day as "October 3, 2026". */
const longDate = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString('en-US', { dateStyle: 'long' });

export function AccessibilityText() {
  const { t } = useTranslation();

  const appName = appConfig.name;
  const frontendUrl = appConfig.frontendUrl;
  const { standard, reviewedAt, provisional, results, limitations, report, whatYouCanDo = [] } = accessibilityReview;
  const notEvaluated = results?.notEvaluated ?? [];
  const conforms = limitations.length === 0 && notEvaluated.length === 0;

  const languages = appConfig.languageCodes.map((lang) => (
    <span key={lang} lang={lang}>
      {t(`c:${lang}`)}
    </span>
  ));
  const oauthNames = enabledOAuthProviders.map(({ name }) => name);
  const signInMethods = [
    isAuthMethodEnabled('passkey') && 'a passkey',
    isAuthMethodEnabled('magic') && 'an email link',
    isAuthMethodEnabled('oauth') && oauthNames.length > 0 && `your ${listed(oauthNames)} account`,
  ].filter((method) => typeof method === 'string');

  return (
    <div id="accessibility-content">
      <LegalSection subject="accessibility" id="overview" lastUpdated="December 10, 2026">
        <p>
          This statement covers the {appName} website and app at{' '}
          <a href={frontendUrl} target="_blank" rel="noreferrer">
            {frontendUrl}
          </a>
          . We want them to work for everyone, including with only a keyboard, a screen reader, magnification or voice control. We aim to meet{' '}
          {standard}.{' '}
          {reviewedAt
            ? `Our review of ${longDate(reviewedAt)} found that ${appName} ${conforms ? 'meets it' : 'partly meets it; see Known limitations'}.`
            : 'Our first full review is in progress.'}
          {provisional && ' These results are provisional.'}
        </p>
        <p>
          Something not working, or need information in another format? Email <SupportEmailLink /> with the page, what happened, your browser and any
          assistive technology.
        </p>
      </LegalSection>

      <LegalSection subject="accessibility" id="what-you-can-do">
        <ul>
          <li>Use light or dark mode. It starts with your device's setting.</li>
          <li>Turn on more contrast under Preferences, in the menu, or on your device: fields, buttons and panels get stronger edges.</li>
          <li>
            Move an item in a list without dragging: focus its drag handle and press the arrow keys, then Tab or Escape. With more contrast, a click
            on the handle opens a menu that moves the item.
          </li>
          {whatYouCanDo.map((item) => (
            <li key={item}>{item}</li>
          ))}
          {languages.length > 1 && <li>Choose your language: {orNodes(languages)}.</li>}
          {signInMethods.length > 0 && <li>Sign in without a password, with {listed(signInMethods)}.</li>}
        </ul>
      </LegalSection>

      <LegalSection subject="accessibility" id="known-limitations">
        {limitations.length > 0 ? (
          <ul>
            {limitations.map(({ description, criteria, workaround }) => (
              <li key={description}>
                {description} (WCAG {criteria.join(', ')}){workaround && <> {workaround}</>}
              </li>
            ))}
          </ul>
        ) : (
          <p>{reviewedAt ? 'Our last review found none.' : 'We list them here once the review is done.'}</p>
        )}
        {notEvaluated.length > 0 && <p>Not evaluated yet: WCAG {notEvaluated.join('; ')}.</p>}
        <p>Content that users add is as accessible as its authors make it. Parts built by others, such as the text editor, count as ours.</p>
      </LegalSection>

      <LegalSection subject="accessibility" id="how-we-test">
        {reviewedAt && results ? (
          <p>We reviewed {results.pagesAndStates} pages and states ourselves, with automatic scans, browser tests and a code review.</p>
        ) : (
          <p>The full review is in progress.</p>
        )}
        {report && (
          <p>
            <a href={report.pdfUrl} download>
              Download the {provisional && 'draft '}conformance report
            </a>{' '}
            ({report.edition}, PDF).
          </p>
        )}
      </LegalSection>
    </div>
  );
}
