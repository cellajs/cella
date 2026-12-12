// review status:unreviewed

import type { ComponentProps, ComponentType } from 'react';
import { appAlerts } from '~/alerts.app';
import { AlertBanner, type AlertContextMode } from '~/modules/common/alerter/alert-banner';

/** An entry of the app's `appAlerts` (`alerts.app.tsx`): a banner, or a component that decides itself whether and how it shows. */
export type AppAlert =
  | (Omit<ComponentProps<typeof AlertBanner>, 'seenIn'> & { modes?: AlertContextMode[] })
  | { id: string; modes?: AlertContextMode[]; component: ComponentType };

export function Alerter({ mode }: { mode: AlertContextMode }) {
  return (
    <>
      {appAlerts.map((alert) => {
        if (!alert.modes?.includes(mode)) return null;
        if ('component' in alert) return <alert.component key={alert.id} />;

        const { id, modes: _modes, children, ...alertProps } = alert;
        return (
          <AlertBanner key={id} id={id} seenIn={mode} {...alertProps}>
            {children}
          </AlertBanner>
        );
      })}
    </>
  );
}
