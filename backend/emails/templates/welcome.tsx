import { appConfig } from 'shared';
import welcomeConfig from '../../../shared/json/text-blocks.app.json';
import { EmailLayout, EmailText } from '../components';
import { Link } from '../components/primitives';
import { i18n, plainText } from '../i18n';
import { greetingStyle, smallTextStyle } from '../styles';
import { defineEmailTemplate, type EmailRecipient, plainParam } from '../types';

type WelcomeRecipient = EmailRecipient & { name: string };

const appName = appConfig.name;

/** Replace the {{appName}} placeholder in app-specific copy with the app name. */
const withAppName = (text: string) => text.replaceAll('{{appName}}', appName);

const { welcomeEmail } = welcomeConfig;

/** The marketing copy is app-specific, in `shared/json/text-blocks.app.json` under `welcomeEmail`. */
export const welcomeEmailTemplate = defineEmailTemplate<Record<string, never>, WelcomeRecipient>()({
  translate(lng, _statics, param = plainParam) {
    return {
      subject: withAppName(welcomeEmail.subject),
      previewText: withAppName(welcomeEmail.subject),
      hiText: i18n.t('backend:email.hi', { lng, name: param('name'), ...plainText }),
      intro: welcomeEmail.intro.map(withAppName),
      stepsHeading: withAppName(welcomeEmail.stepsHeading),
      steps: welcomeEmail.steps,
      ps: withAppName(welcomeEmail.ps),
      signOff: withAppName(welcomeEmail.signOff),
      founderName: welcomeEmail.founderName,
      founderRole: withAppName(welcomeEmail.founderRole),
      supportText: i18n.t('backend:email.support_email', { lng }),
    };
  },
  component({ previewText, hiText, intro, stepsHeading, steps, ps, signOff, founderName, founderRole, supportText, frame }) {
    return (
      <EmailLayout frame={frame} previewText={previewText} avatarName={founderName} supportText={supportText}>
        <EmailText style={greetingStyle}>{hiText}</EmailText>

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
