// review status:unreviewed

import { AnimatePresence, motion } from 'motion/react';
import type { ComponentProps, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useOnlineManager } from '~/hooks/use-online-manager';
import type { TKey } from '~/lib/i18n-locales';
import { useAlertStore } from '~/modules/common/alerter/alert-store';
import type { IconComponent } from '~/modules/common/icons/types';
import { collapseMotion } from '~/modules/common/motion-presets';
import { Alert, AlertAction, AlertDescription, AlertTitle } from '~/modules/ui/alert';
import { useUIStore } from '~/modules/ui/ui-store';

export type AlertContextMode = 'public' | 'app';

interface AlertBannerProps {
  className?: string;
  id: string;
  icon?: IconComponent;
  children: ReactNode;
  title?: TKey;
  action?: ReactNode;
  variant?: ComponentProps<typeof Alert>['variant'];
  animate?: boolean;
  /** The layout whose list of seen alerts records the close (default: 'app') */
  seenIn?: AlertContextMode;
}

/** A banner entry of the app's `alertsConfig` (`alert-config.app.tsx`), shown in the layouts it lists. */
export type AlertConfigEntry = Omit<AlertBannerProps, 'seenIn'> & { modes?: AlertContextMode[] };

export function AlertBanner({ id, icon: Icon, children, className, title, action, variant, animate, seenIn = 'app' }: AlertBannerProps) {
  const { t } = useTranslation();
  const alertsSeen = useAlertStore((state) => state.alertsSeen);
  const setAlertSeen = useAlertStore((state) => state.setAlertSeen);
  const isServerDown = useAlertStore((state) => state.downAlert);
  const isOnline = useOnlineManager();
  const publicAlertsSeen = useUIStore((state) => state.publicAlertsSeen);
  const setPublicAlertSeen = useUIStore((state) => state.setPublicAlertSeen);

  const isPublicContext = seenIn === 'public';
  const seenAlerts = isPublicContext ? publicAlertsSeen : alertsSeen;
  const setAsSeen = () => (isPublicContext ? setPublicAlertSeen(id) : setAlertSeen(id));
  const showAlert = !isServerDown && isOnline && !seenAlerts.includes(id);

  const alertContent = (
    <Alert variant={variant} onClose={setAsSeen} className={className}>
      {Icon && <Icon />}
      {title && <AlertTitle>{t(title)}</AlertTitle>}
      <AlertDescription>{children}</AlertDescription>
      {action && <AlertAction>{action}</AlertAction>}
    </Alert>
  );

  if (animate) {
    return (
      <AnimatePresence initial={false}>
        {showAlert && (
          // The wrapper's measured height includes the alert's margin, which opens and closes with the block
          <motion.div key={id} {...collapseMotion} className="overflow-hidden">
            {alertContent}
          </motion.div>
        )}
      </AnimatePresence>
    );
  }

  if (!showAlert) return null;
  return alertContent;
}
