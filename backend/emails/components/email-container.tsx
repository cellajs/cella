import { appConfig } from 'shared';
import { headStyles } from '../styles';
import { Body, Container, Head, Html, Preview } from './primitives';

interface EmailContainerProps {
  lang: string;
  previewText: string;
  bodyStyle?: React.CSSProperties;
  containerStyle?: React.CSSProperties;
  headChildren?: React.ReactNode;
  children: React.ReactNode;
}

export const EmailContainer = ({ lang, previewText, bodyStyle, containerStyle, headChildren, children }: EmailContainerProps) => (
  <Html lang={lang}>
    <Head>
      <meta name="color-scheme" content="light" />
      <meta name="supported-color-schemes" content="light" />
      <style>{headStyles}</style>
      {headChildren}
    </Head>
    <Body
      style={{
        backgroundColor: appConfig.theme.email.page,
        fontFamily: 'sans-serif',
        margin: 'auto',
        padding: '0 0.625rem',
        ...bodyStyle,
      }}
    >
      <Preview>{previewText}</Preview>
      <Container style={{ maxWidth: '30rem', width: '100%', margin: '0 auto', ...containerStyle }}>{children}</Container>
    </Body>
  </Html>
);
