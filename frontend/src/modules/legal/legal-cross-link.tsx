// review:reviewed by:flipvanhaaren (2026-12-16, 1a11cefc)

import { Link } from '@tanstack/react-router';
import { createContext, type ReactNode, use } from 'react';
import { InlineLinkButton } from '~/modules/common/inline-link-button';
import type { LegalSubject } from '~/modules/legal/legal-config';

/** Null on the `/legal` page itself, where cross-links fall back to router links. */
export const LegalDialogNavContext = createContext<((subject: LegalSubject) => void) | null>(null);

export function LegalCrossLink({ subject, children }: { subject: LegalSubject; children: ReactNode }) {
  const navigateInDialog = use(LegalDialogNavContext);

  if (navigateInDialog) return <InlineLinkButton onClick={() => navigateInDialog(subject)}>{children}</InlineLinkButton>;

  return (
    <Link to="/legal/$subject" params={{ subject }}>
      {children}
    </Link>
  );
}
