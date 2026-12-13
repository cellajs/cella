// review:flipvanhaaren status:reviewed (2026-12-13, dd3d3ea9)

import { appConfig } from 'shared';
import { escapeString } from '../renderer/escape-string';
import { Section } from './primitives';

const { button, buttonEdge, buttonLabel } = appConfig.theme.email;

const width = 200;
const height = 38;
const borderSize = 2;

/** Outlook for Windows draws this VML pill and hides the link; raw HTML, so the link and label are escaped here. */
const vmlButton = (href: string, label: string) => `<!--[if mso]>
            <v:roundrect href="${escapeString(href)}" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" style="height:${height}px;v-text-anchor:middle;width:${width}px;" arcsize="50%" strokecolor=${buttonEdge} strokeweight="${borderSize}px" fillcolor=${button}>
            <w:anchorlock/>
            <center style="font-size:16px;color:${buttonLabel};">
            ${escapeString(label)}
            </center></v:roundrect>
            <![endif]-->`;

const linkStyle = {
  '-webkit-text-size-adjust': 'none',
  borderRadius: 999,
  display: 'inline-block',
  fontSize: '1rem',
  lineHeight: `${height - 2 * borderSize}px`,
  maxWidth: width,
  textAlign: 'center',
  textDecoration: 'none',
  width: '100%',
  border: `${borderSize}px solid ${buttonEdge}`,
  msoBorderAlt: 'none',
  backgroundColor: button,
  color: buttonLabel,
  padding: '0.75rem 1.25rem',
  fontWeight: 600,
  msoHide: 'all',
} as const;

/** The email's one action; Outlook for Windows draws its VML button from the theme's colors, never from `style`. */
export const EmailButton = ({ href, children }: { href: string; children: string }) => (
  <Section style={{ textAlign: 'center', marginBottom: '2rem', marginTop: '2rem' }}>
    <table width="100%" border={0} cellPadding={0} cellSpacing={0} style={{ borderCollapse: 'collapse' }} role="presentation">
      <tbody>
        <tr>
          <td align="center">
            {/* biome-ignore lint/security/noDangerouslySetInnerHtml: vmlButton escapes the link and the label */}
            <span dangerouslySetInnerHTML={{ __html: vmlButton(href, children) }} />
            <a href={href} style={linkStyle}>
              {children}
            </a>
          </td>
        </tr>
      </tbody>
    </table>
  </Section>
);
