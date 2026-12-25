// review:unreviewed

import { Toast, type ToastManager, type ToastManagerAddOptions } from '@base-ui/react/toast';
import i18n from 'i18next';
import type { ReactNode } from 'react';
import type { TKey } from '~/lib/i18n-locales';
import { prefersMoreContrast } from '~/modules/common/use-more-contrast';
import type { ToastData } from '~/modules/ui/toast';

type ToastSeverity = 'success' | 'error' | 'info' | 'warning';

type ToastOptions = Omit<ToastManagerAddOptions<ToastData>, 'title' | 'type'>;

const toastMs = 4_000;
const longToastMs = 10_000;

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

/** 0 never closes: a reader who asks for more contrast likely needs more time. */
function timeoutFor(type: ToastSeverity | undefined, options: ToastOptions) {
  if (prefersMoreContrast()) return 0;
  return options.timeout ?? (type === 'error' || options.description ? longToastMs : toastMs);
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

export const toaster = Object.assign(show(), { success: show('success'), info: show('info'), warning: show('warning'), error: show('error'), close });

/** Names the act that waits for a connection, such as `c:offline.invite`. */
export const toastOffline = (act: TKey = 'c:offline.act'): void => {
  toaster.warning(i18n.t(act));
};

export const toastDeleteResult = (resource: TKey, total: number, rejected = 0) => {
  const count = total - rejected;
  if (count === 1) toaster.success(i18n.t('c:success.delete_resource', { resource: i18n.t(resource) }));
  if (count > 1) toaster.success(i18n.t('c:success.delete_resource_counted', { count, resource: i18n.t(resource, { count }) }));
  if (rejected === 1) toaster.warning(i18n.t('error:delete_resource', { resource: i18n.t(resource) }));
  if (rejected > 1) toaster.warning(i18n.t('error:delete_resource_counted', { count: rejected, resource: i18n.t(resource, { count: rejected }) }));
};
