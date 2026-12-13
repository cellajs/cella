// review:flipvanhaaren status:reviewed (2026-12-13, 6a5ef5e4)

import { appConfig } from 'shared';
import type { RequestDetailRow } from '../frame';
import { smallTextStyle } from '../styles';

const { muted } = appConfig.theme.email;
const labelStyle: React.CSSProperties = { ...smallTextStyle, color: muted, fontWeight: 600, padding: '0 0.75rem 0 0', verticalAlign: 'top' };
const valueStyle: React.CSSProperties = { ...smallTextStyle, color: muted, padding: 0 };

/** Country, browser and time of the request that caused the email, as label and value rows. */
export const EmailRequestDetails = ({ rows }: { rows: RequestDetailRow[] }) => (
  <table role="presentation" cellPadding="0" cellSpacing="0" border={0} className="request-details">
    <tbody>
      {rows.map((row) => (
        <tr key={row.label}>
          <td className="email-muted" style={labelStyle}>
            {row.label}
          </td>
          <td className="email-muted" style={valueStyle}>
            {row.value}
          </td>
        </tr>
      ))}
    </tbody>
  </table>
);
