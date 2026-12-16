// review:reviewed by:flipvanhaaren (2026-12-16, 9fc3fcbc)

import type { ComponentType } from 'react';
import type { LegalSubject } from '~/modules/legal/legal-config';
import { lazyNamed } from '~/utils/lazy-named';

/** The text of each legal subject; `legalConfig` holds none, since the texts import it. */
export const legalTextComponents = {
  privacy: lazyNamed(() => import('~/modules/legal/privacy-text'), 'PrivacyText'),
  terms: lazyNamed(() => import('~/modules/legal/terms-text'), 'TermsText'),
  accessibility: lazyNamed(() => import('~/modules/legal/accessibility-text'), 'AccessibilityText'),
} satisfies Record<LegalSubject, ComponentType & { preload: () => Promise<void> }>;
