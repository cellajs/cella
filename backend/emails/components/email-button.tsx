import { appConfig } from 'shared';
import { Button, Section } from './primitives';

const { button, buttonEdge, buttonLabel } = appConfig.theme.email;

/** The email's one action; Outlook for Windows draws its VML button from the color props, never from `style`. */
export const EmailButton = ({ ButtonText, href }: { ButtonText: string; href: string }) => (
  <Section style={{ textAlign: 'center', marginBottom: '2rem', marginTop: '2rem' }}>
    <Button
      align="center"
      height={38}
      width={200}
      backgroundColor={button}
      textColor={buttonLabel}
      borderColor={buttonEdge}
      borderSize={2}
      borderRadius={999}
      style={{ padding: '0.75rem 1.25rem', fontSize: '1rem', fontWeight: 600 }}
      href={href}
    >
      {ButtonText}
    </Button>
  </Section>
);
