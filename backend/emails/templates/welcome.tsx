// review:reviewed by:flipvanhaaren (2026-12-13, 841885ef)

import { appConfig } from 'shared';
import welcomeConfig from '../../../shared/json/text-blocks.app.json';
import { EmailGreeting, EmailLayout, EmailText } from '../components';
import { Link } from '../components/primitives';
import { emailI18n, plainText } from '../email-i18n';
import { smallTextStyle } from '../styles';
import { defineEmailTemplate, type EmailRecipient, plainParam } from '../types';

interface WelcomeRecipient extends EmailRecipient {
  name: string;
}

const appName = appConfig.name;

const withAppName = (text: string) => text.replaceAll('{{appName}}', appName);

const { welcomeEmail } = welcomeConfig;

/** The marketing copy is app-specific, in `shared/json/text-blocks.app.json` under `welcomeEmail`. */
export const welcomeEmailTemplate = defineEmailTemplate<Record<string, never>, WelcomeRecipient>()({
  name: 'welcome',
  translate(lng, _statics, param = plainParam) {
    return {
      subject: withAppName(welcomeEmail.subject),
      previewText: withAppName(welcomeEmail.subject),
      hiText: emailI18n.t('backend:email.hi', { lng, name: param('name'), ...plainText }),
      intro: welcomeEmail.intro.map(withAppName),
      stepsHeading: withAppName(welcomeEmail.stepsHeading),
      steps: welcomeEmail.steps,
      ps: withAppName(welcomeEmail.ps),
      signOff: withAppName(welcomeEmail.signOff),
      founderName: welcomeEmail.founderName,
      founderRole: withAppName(welcomeEmail.founderRole),
    };
  },
  component({ previewText, hiText, intro, stepsHeading, steps, ps, signOff, founderName, founderRole, frame }) {
    return (
      <EmailLayout frame={frame} previewText={previewText} avatarName={founderName}>
        <EmailGreeting>{hiText}</EmailGreeting>

        {intro.map((paragraph) => (
          <EmailText key={paragraph}>{paragraph}</EmailText>
        ))}

        <EmailText style={{ marginTop: '1.5rem' }}>{stepsHeading}</EmailText>
        <ol style={{ paddingLeft: '1.25rem', margin: '0.5rem 0 1.5rem' }}>
          {steps.map((step) => (
            <li key={step.href} style={{ margin: '0.375rem 0' }}>
              <Link href={step.href} style={{ color: '#000', textDecoration: 'underline' }}>
                {step.label}
              </Link>
            </li>
          ))}
        </ol>

        <EmailText style={smallTextStyle}>{ps}</EmailText>

        <EmailText style={{ marginTop: '1.5rem' }}>{signOff}</EmailText>
        <EmailText style={{ margin: '0' }}>{founderName}</EmailText>
        <EmailText style={{ ...smallTextStyle, margin: '0' }}>
          {founderRole}, {appName}
        </EmailText>
      </EmailLayout>
    );
  },
  preview: { statics: {}, recipient: { name: 'Emily' } },
});
