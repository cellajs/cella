// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { zCreatePushSubscriptionBody } from 'sdk/zod.gen';
import { appConfig } from 'shared';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { fetchPushVapid, registerPushSubscription, unregisterPushSubscription } from '~/modules/notification/query';

const isPushSupported = () =>
  appConfig.has.push && typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/**
 * Ends this browser's subscription, whoever it was made for: no push arrives after it, whatever the server still holds.
 * `ready` never resolves without a registered worker (dev), hence `getRegistration`.
 */
export async function dropPushSubscription(): Promise<void> {
  if (!isPushSupported()) return;
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  await subscription?.unsubscribe();
}

/** Call `enable` from a user gesture only: it runs the permission prompt. */
export function usePushSubscription() {
  // Compiler gap: try/finally in the enable and disable handlers.
  'use no memo';
  const [supported, setSupported] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isPushSupported()) return;
    let cancelled = false;
    void (async () => {
      try {
        const [{ publicKey, subscribed }, registration] = await Promise.all([fetchPushVapid(), navigator.serviceWorker.ready]);
        if (cancelled || !publicKey) return;
        setSupported(true);
        const existing = await registration.pushManager.getSubscription();
        if (!cancelled) setEnabled(subscribed && Boolean(existing) && Notification.permission === 'granted');
      } catch {
        // Offline or a failed key request: the toggle stays hidden.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const enable = async () => {
    if (!onlineManager.isOnline()) return toastOffline('c:offline.push');
    setBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') return;

      const [{ publicKey }, registration] = await Promise.all([fetchPushVapid(), navigator.serviceWorker.ready]);
      if (!publicKey) return;

      // A subscription left by another user of this browser, or one the server dropped, would be returned as it is.
      await dropPushSubscription();
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      await registerPushSubscription(zCreatePushSubscriptionBody.parse(subscription.toJSON()));
      setEnabled(true);
    } catch {
      // A rejected subscribe or a failed request leaves the switch off.
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    if (!onlineManager.isOnline()) return toastOffline('c:offline.push');
    setBusy(true);
    try {
      await dropPushSubscription();
      setEnabled(false);
      await unregisterPushSubscription();
    } catch {
      // A failed unsubscribe leaves the switch on; after a failed request the next push finds the endpoint gone.
    } finally {
      setBusy(false);
    }
  };

  return { supported, enabled, busy, enable, disable };
}

/** `applicationServerKey` wants raw bytes; VAPID keys travel base64url-encoded. */
function urlBase64ToUint8Array(base64: string) {
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}
