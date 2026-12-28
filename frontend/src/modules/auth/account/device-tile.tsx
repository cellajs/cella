// review:unreviewed

import { MonitorIcon, SmartphoneIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Session } from '~/modules/auth/account/types';
import { ExpandableTile, ExpandableTileDetail, type ExpandableTileProps, TileIconBadge } from '~/modules/common/expandable-tile';
import type { IconComponent } from '~/modules/common/icons/types';

/** What a session or a passkey records of the browser it was made in. */
type Device = Pick<Session, 'deviceType' | 'deviceName' | 'deviceOs' | 'browser'>;

interface DeviceTileProps extends Omit<ExpandableTileProps, 'icon' | 'title'> {
  device: Device;
  /** Marks what the device holds, such as a passkey. */
  iconBadge?: IconComponent;
}

export function DeviceTile({ device, iconBadge, details, ...props }: DeviceTileProps) {
  const { t } = useTranslation();

  const isDesktop = device.deviceType === 'desktop';
  // A browser on its OS tells two browsers on one machine apart. An Android browser's model takes the OS's place; an Apple name only repeats it.
  const place = (device.deviceOs === 'Android' && device.deviceName) || device.deviceOs;
  const browserOn = device.browser && place ? t('c:browser_on', { browser: device.browser, device: place }) : null;
  const name = browserOn || device.deviceName || device.browser || device.deviceOs || t('c:unknown_device');

  return (
    <ExpandableTile
      icon={
        <>
          {isDesktop ? <MonitorIcon /> : <SmartphoneIcon />}
          {iconBadge && <TileIconBadge icon={iconBadge} />}
        </>
      }
      // The icon is decorative: the device type is read with the name.
      title={
        <>
          <span className="sr-only">{t(isDesktop ? 'c:desktop' : 'c:mobile')} </span>
          {name}
        </>
      }
      details={
        <>
          {details}
          {device.deviceName && !name.includes(device.deviceName) && (
            <ExpandableTileDetail label={t('c:device')}>{device.deviceName}</ExpandableTileDetail>
          )}
        </>
      }
      {...props}
    />
  );
}
