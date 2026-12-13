// review:flipvanhaaren status:reviewed (2026-12-13, 4ab7c68d)

import type { JSX } from 'react';

export const EmailHeader = ({ headerText }: { headerText: React.ReactNode }): JSX.Element => (
  <h1
    style={{
      margin: '1.875rem 0',
      padding: '0',
      textAlign: 'center',
      fontSize: '1.5rem',
      fontWeight: 400,
      color: '#000000',
    }}
  >
    {headerText}
  </h1>
);
