// review:flipvanhaaren status:reviewed (2026-12-12, 396fbf9a)

import type { MouseEvent } from 'react';

/** The browser turns a click with a modifier key into a new tab, a new window or a download. */
export const isModifiedClick = (event: MouseEvent) => event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
