// review:unreviewed

import { Toast, type ToastManager, type ToastManagerAddOptions } from '@base-ui/react/toast';
import i18n from 'i18next';
import type { ReactNode } from 'react';
import type { TKey } from '~/lib/i18n-locales';
import { prefersMoreContrast } from '~/modules/common/use-more-contrast';
import type { ToastData } from '~/modules/ui/toast';

/** Toast variants with their own icon. */
type ToastSeverity = 'success' | 'error' | 'info' | 'warning';

/** Base UI toast options; the message and severity come from the call. */
type ToastOptions = Omit<ToastManagerAddOptions<ToastData>, 'title' | 'type'>;

// Errors and toasts with a description carry more to read, so they stay longer
const timeout = 4_000;
const longTimeout = 10_000;

const manager = Toast.createToastManager<ToastData>();
let held: ToastManagerAddOptions<ToastData>[] = [];
let subscriberCount = 0;
let frontmostId: string | undefined;

/** Toasts shown before any `Toaster` subscribes wait for the first subscriber: a bare manager drops them. */
export const toastManager: ToastManager<ToastData> = {
  ...manager,
  ' subscribe': (listener) => {
    const unsubscribe = manager[' subscribe'](listener);
    subscriberCount += 1;
    for (const options of held.splice(0)) manager.add(options);
    return () => {
      subscriberCount -= 1;
      unsubscribe();
    };
  },
};

function add(options: ToastManagerAddOptions<ToastData>) {
  if (subscriberCount > 0) return manager.add(options);
  const id = options.id ?? crypto.randomUUID();
  held.push({ ...options, id });
  return id;
}

function close(id?: string) {
  if (subscriberCount > 0) return manager.close(id);
  held = id === undefined ? [] : held.filter((options) => options.id !== id);
}

/** More contrast keeps every toast open: a reader who needs stronger edges likely needs more time as well. */
function timeoutFor(type: ToastSeverity | undefined, options: ToastOptions) {
  if (prefersMoreContrast()) return 0;
  return options.timeout ?? (type === 'error' || options.description ? longTimeout : timeout);
}

/** Base UI updates a known id in place: a covered repeat closes first to show on top, unless the caller set the id. */
function show(type?: ToastSeverity) {
  return (message: ReactNode, options: ToastOptions = {}) => {
    const id = options.id ?? (typeof message === 'string' ? `toast:${message}` : undefined);
    if (!options.id && id && id !== frontmostId) close(id);
    frontmostId = add({ priority: type === 'error' ? 'high' : 'low', ...options, id, title: message, type, timeout: timeoutFor(type, options) });
    return frontmostId;
  };
}

/** Shows a toast and returns its id: `toaster(message)` plain, `toaster.<severity>(message)` with an icon. */
export const toaster = Object.assign(show(), { success: show('success'), info: show('info'), warning: show('warning'), error: show('error'), close });

export const toastOffline = (): void => {
  toaster.warning(i18n.t('c:action.offline.text'));
};

/** Toasts how many of `total` rows a delete removed and how many it refused. */
export const toastDeleteResult = (resource: TKey, total: number, refused = 0) => {
  const count = total - refused;
  if (count === 1) toaster.success(i18n.t('c:success.delete_resource', { resource: i18n.t(resource) }));
  if (count > 1) toaster.success(i18n.t('c:success.delete_resource_counted', { count, resource: i18n.t(resource, { count }) }));
  if (refused === 1) toaster.warning(i18n.t('error:delete_resource', { resource: i18n.t(resource) }));
  if (refused > 1) toaster.warning(i18n.t('error:delete_resource_counted', { count: refused, resource: i18n.t(resource, { count: refused }) }));
};
