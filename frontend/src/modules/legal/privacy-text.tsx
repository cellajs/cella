// review status:unreviewed

import { appConfig, isAuthMethodEnabled } from 'shared';
import { enabledOAuthProviders } from '~/modules/auth/oauth-method';
import { monitoringService } from '~/modules/legal/legal-config';
import { LegalContact, SupportEmailLink } from '~/modules/legal/legal-contact';
import { LegalSection } from '~/modules/legal/legal-section';
import { ProcessedDataTypes, RetentionSchedule, RetentionSummary, Subprocessors } from '~/modules/legal/legal-tables';

export function PrivacyText() {
  const appName = appConfig.name;
  const company = appConfig.company.name;
  const mapHost = appConfig.mapStyleUrls.light && new URL(appConfig.mapStyleUrls.light).hostname;
  const signInSources = new Intl.ListFormat('en', { type: 'disjunction' }).format([
    ...(isAuthMethodEnabled('oauth') ? enabledOAuthProviders.map(({ name }) => name) : []),
    ...(isAuthMethodEnabled('sso') ? ['your institution'] : []),
  ]);

  return (
    <div id="privacy-content">
      <LegalSection subject="privacy" id="overview" lastUpdated="December 9, 2026">
        <p>
          {company} ("we") runs {appName} (the "Service") for organizations. This policy explains how we handle personal data under the EU General
          Data Protection Regulation (GDPR). We are the controller of your account data. Content your organization puts in the Service, such as files,
          is its responsibility: we process it on its behalf, and sign a data processing agreement with any organization that asks for one.
        </p>
        <p>Questions about this policy? Contact us.</p>
        <LegalContact className="mt-8" />
      </LegalSection>

      <LegalSection subject="privacy" id="how-we-use-data">
        <p>
          We get personal data from you and from your use of the Service
          {signInSources && <>, and from {signInSources} when you sign in through them</>}. You need an email address to use the Service. We do not
          sell your data, use it for advertising or make automated decisions about you.
        </p>
        {appConfig.has.demos && (
          <p>
            A demo needs no email address: it runs on a throwaway account that only your browser can open. To cap how many demos one address takes, we
            keep a hash of your IP address for a day.
          </p>
        )}
        <ProcessedDataTypes />
        {monitoringService && (
          <p>
            Our servers and your browser report to {monitoringService.name}, our monitoring service: each request, each page you open and, when
            something fails, the error and the steps before it. Reports name you only by your user id and leave out your IP address, passwords,
            sign-in tokens and what you type in forms and searches. To count active days, we keep the last two days you were active, in each
            organization and in the Service, until your account is deleted.
          </p>
        )}
      </LegalSection>

      <LegalSection subject="privacy" id="retention">
        <RetentionSummary />
        <RetentionSchedule />
      </LegalSection>

      <LegalSection subject="privacy" id="data-processing">
        <p>We share personal data only:</p>
        <ul>
          <li>
            <strong>Within your organization</strong>: members see your profile with your name and email address, when you were last active and the
            content you contribute. Those who manage its members also see the email addresses of people invited to the organization.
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
      </LegalSection>

      <LegalSection subject="privacy" id="subprocessors">
        <Subprocessors />
      </LegalSection>

      <LegalSection subject="privacy" id="cookies">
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
      </LegalSection>

      <LegalSection subject="privacy" id="security">
        <p>
          The Service runs on servers in the EU and encrypts data in transit (TLS). Our database holds session tokens and IP addresses only as hashes,
          and roles limit who can access what. If a breach puts your data at risk, we inform those affected as the GDPR requires. Report security
          issues to <a href={`mailto:${appConfig.securityEmail}`}>{appConfig.securityEmail}</a>.
        </p>
      </LegalSection>

      <LegalSection subject="privacy" id="your-rights">
        <p>
          You can ask us to access, correct, delete or export your data, to restrict its use, or object to it, and you can stop non-essential emails.
          Email <SupportEmailLink /> and we reply within one month. For content your organization controls, we pass your request on to it.
        </p>
        <p>You can also complain to a data protection authority, for example in the EU country where you live or work.</p>
      </LegalSection>

      <LegalSection subject="privacy" id="changes">
        <p>We announce material changes to this policy at least two weeks in advance, by email or in the Service.</p>
      </LegalSection>
    </div>
  );
}
