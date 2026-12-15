// review:unreviewed

import { createExtension, createStore, type ExtensionOptions } from '@blocknote/core';

interface ChecklistExtensionOptions {
  /** False renders the checkboxes disabled. */
  toggles?: boolean;
}

/** Checklist checkbox state; an instance a host passes in `extensions` wins over the editor's default instance. */
export const checklistExtension = createExtension(({ options }: ExtensionOptions<ChecklistExtensionOptions | undefined>) => ({
  key: 'checklist' as const,
  store: createStore<{ toggles: boolean }>({ toggles: options?.toggles ?? false }),
}));
