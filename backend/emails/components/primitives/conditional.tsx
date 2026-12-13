// review:flipvanhaaren status:reviewed (2026-12-13, 248997cf)

import type React from 'react';
import type { JsxEmailComponent } from '../../renderer/types.js';
import { Raw } from './raw.js';

export interface ConditionalProps {
  children?: React.ReactNode;
}

/**
 * Wraps children in a conditional comment that only Outlook reads.
 * Older Outlook/Word parsers need the `<![endif]/-->` terminator: adjacent comments otherwise spill over.
 */
export const Conditional: JsxEmailComponent<ConditionalProps> = ({ children }) => (
  <>
    <Raw content="<!--[if mso]>" />
    {children}
    <Raw content="<![endif]/-->" />
  </>
);

Conditional.displayName = 'Conditional';
