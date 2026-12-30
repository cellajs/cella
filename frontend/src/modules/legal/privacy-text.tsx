// review:reviewed by:flipvanhaaren (2026-12-16, e4a377af)

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig, hierarchy, isAuthMethodEnabled } from 'shared';
import { lowercaseLabel } from 'shared/i18n-text';
import { monitoringService } from '~/modules/legal/legal-config';
import { appPrivacyText } from '~/modules/legal/legal-config.app';
import { LegalContact, SupportEmailLink } from '~/modules/legal/legal-contact';
import { LegalSection } from '~/modules/legal/legal-section';
import { ProcessedDataTypes, RetentionSchedule, RetentionSummary, Subprocessors } from '~/modules/legal/legal-tables';
import { formatList } from '~/utils/format-list';

export function PrivacyText() {
  const { t, i18n } = useTranslation();
  const appName = appConfig.name;
  const company = appConfig.company.name;
  const mapHost = appConfig.mapStyleUrls.light && new URL(appConfig.mapStyleUrls.light).hostname;
  // Channel types below the organization, as the app labels them
  const nestedChannels = formatList(
    hierarchy.channelTypes.filter((type) => hierarchy.getParent(type) !== null).map((type) => lowercaseLabel(t(`c:${type}`), i18n.language)),
    'disjunction',
  );

  return (
    <div id="privacy-content">
      <PrivacySection id="overview" lastUpdated="December 23, 2026">
        <p>
          {company} ("we") runs {appName} (the "Service") for organizations. This policy explains how we handle personal data under the EU General
          Data Protection Regulation (GDPR). We are the controller of your account data. Content your organization puts in the Service is its
          responsibility: we process it on its behalf. We can sign a data processing agreement (DPA) upon request.
        </p>
        <p>Questions about this policy? Contact us.</p>
        <LegalContact className="mt-8" />
      </PrivacySection>

      <PrivacySection id="how-we-use-data">
        <p>
          We get personal data from you and from your use of the Service
          {isAuthMethodEnabled('sso') && ', and from your institution when you sign in through it'}. You need an email address to use the Service. We
          do not sell your data, use it for advertising or make automated decisions about you.
        </p>
        {appConfig.has.demos && (
          <p>
            A demo needs no email address: it runs on a throwaway account that only your browser can open. It keeps a session cookie in your browser.
            To cap how many demos one address takes, we keep a hash of your IP address for a day.
          </p>
        )}
        <ProcessedDataTypes />
        {monitoringService && (
          <p>
            Our servers and your browser report to {monitoringService.name}, our monitoring service: each request, each page you open and, when
            something fails, the error and the steps before it. Reports identify you only by your user id, with your role in the organization. They
            leave out your IP address, passwords, sign-in tokens and what you type in forms and searches. To count active days, we keep the last two
            days you were active, in each organization and in the Service, until your account is deleted.
          </p>
        )}
      </PrivacySection>

      <PrivacySection id="retention">
        <RetentionSummary />
        <RetentionSchedule />
      </PrivacySection>

      <PrivacySection id="data-processing">
        <p>We share personal data only:</p>
        <ul>
          <li>
            <strong>Within your organization</strong>: members see your profile with your name and email address, when you were last active and the
            content you contribute.{nestedChannels && ` Anyone in the same ${nestedChannels} as you also sees your profile.`} Those who manage its
            members also see the email addresses of people invited to the organization.
          </li>
          <li>
            <strong>With subprocessors</strong> that run parts of the Service for us, listed below.
          </li>
          <li>
            <strong>When the law requires it</strong>, or to protect rights and safety.
          </li>
          <li>
            <strong>In a merger, acquisition or asset sale.</strong>
          </li>
        </ul>
      </PrivacySection>

      <PrivacySection id="subprocessors">
        <Subprocessors />
      </PrivacySection>

      <PrivacySection id="cookies">
        <p>
          Our sign-in cookies keep you signed in and protect your account. One recognizes your browser for up to 400 days, so we can warn you about
          sign-ins from a new device. Your preferences and offline copies of your data stay in your browser's storage.
          {monitoringService && ' Monitoring sets no cookies and stores nothing in your browser.'} We use no advertising cookies.
        </p>
        {(appConfig.has.chatSupport || mapHost) && (
          <ul>
            {appConfig.has.chatSupport && <li>The support chat by Gleap sets its own cookies.</li>}
            {mapHost && <li>The map on our contact form loads from {mapHost}, which receives your IP address.</li>}
          </ul>
        )}
      </PrivacySection>

      <PrivacySection id="security">
        <p>
          The Service runs on servers in the EU and encrypts data in transit (TLS). Our database holds session tokens and your IP address only as
          hashes, and roles limit who can access what. If a breach puts your data at risk, we inform those affected as the GDPR requires. Report
          security issues to <a href={`mailto:${appConfig.securityEmail}`}>{appConfig.securityEmail}</a>.
        </p>
      </PrivacySection>

      <PrivacySection id="your-rights">
        <p>
          You can ask us to access, correct, delete or export your data, to restrict its use, or object to it. You can also stop non-essential emails.
          Email <SupportEmailLink /> and we reply within one month. For content your organization controls, we pass your request on to it.
        </p>
        <p>You can also complain to a data protection authority, for example in the EU country where you live or work.</p>
      </PrivacySection>

      <PrivacySection id="changes">
        <p>We announce substantive changes to this policy at least two weeks in advance: by email or in the Service.</p>
      </PrivacySection>
    </div>
  );
}

/** A privacy section with the paragraphs `appPrivacyText` adds to it, followed by the sections it adds after it. */
function PrivacySection({ id, lastUpdated, children }: { id: string; lastUpdated?: string; children: ReactNode }) {
  const paragraphs = (texts: string[]) => texts.map((text) => <p key={text}>{text}</p>);

  return (
    <>
      <LegalSection page="privacy" id={id} lastUpdated={lastUpdated}>
        {children}
        {paragraphs(appPrivacyText.flatMap((text) => ('section' in text && text.section === id ? text.paragraphs : [])))}
      </LegalSection>
      {appPrivacyText.flatMap((text) =>
        'after' in text && text.after === id
          ? [
              <LegalSection key={text.id} page="privacy" id={text.id}>
                {paragraphs(text.paragraphs)}
              </LegalSection>,
            ]
          : [],
      )}
    </>
  );
}
