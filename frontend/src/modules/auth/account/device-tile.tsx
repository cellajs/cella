// review:unreviewed

import { MonitorIcon, SmartphoneIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ExpandableTile, ExpandableTileDetail, type ExpandableTileProps, TileIconBadge } from '~/modules/common/expandable-tile';
import type { IconComponent } from '~/modules/common/icons/types';

/** What a session or a passkey records of the browser it was made in. */
interface Device {
  deviceType: 'desktop' | 'mobile';
  deviceName: string | null;
  deviceOs: string | null;
  browser: string | null;
}

interface DeviceTileProps extends Omit<ExpandableTileProps, 'icon' | 'title'> {
  device: Device;
  /** Marks what the device holds, such as a passkey. */
  iconBadge?: IconComponent;
}

export function DeviceTile({ device, iconBadge, details, ...props }: DeviceTileProps) {
  const { t } = useTranslation();

  const isDesktop = device.deviceType === 'desktop';
  // A browser on its OS tells two browsers on one machine apart. Only Apple and Android user agents name a model.
  const browserOnOs = device.browser && device.deviceOs ? t('c:browser_on', { browser: device.browser, os: device.deviceOs }) : null;
  const name = browserOnOs || device.deviceName || device.browser || device.deviceOs || t('c:unknown_device');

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
          {device.deviceName && device.deviceName !== name && <ExpandableTileDetail label={t('c:device')}>{device.deviceName}</ExpandableTileDetail>}
        </>
      }
      {...props}
    />
  );
}
