// review:unreviewed

import { type ComponentType, lazy } from 'react';
import { env } from '~/env';

const load = async () => ({ default: (await import('~/modules/page/inline-editor/inline-editor')).InlineEditor });

/** Read from `import.meta.env` right here: a production build then drops the import with its libraries. */
export const InlineEditor: ComponentType = import.meta.env.DEV && env.VITE_PAGE_EDITOR ? lazy(load) : () => null;
