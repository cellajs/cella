// review status:unreviewed

import { CameraIcon, ChevronLeftIcon, LinkIcon, MicIcon, MonitorIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TKey } from '~/lib/i18n-locales';
import type { IconComponent } from '~/modules/common/icons/types';
import { TooltipButton } from '~/modules/common/tooltip-button';
import type { Plugins } from '~/modules/common/uploader/types';
import { Button } from '~/modules/ui/button';

/** A place a file comes from other than the device's files, each with a view of its own. */
export type Source = Exclude<Plugins[number], 'image-editor'>;

const hasMediaDevices = () => 'mediaDevices' in navigator;

const sources: Record<Source, { icon: IconComponent; label: TKey; usable: () => boolean }> = {
  webcam: { icon: CameraIcon, label: 'c:camera', usable: hasMediaDevices },
  'screen-capture': { icon: MonitorIcon, label: 'c:screen', usable: () => hasMediaDevices() && 'getDisplayMedia' in navigator.mediaDevices },
  audio: { icon: MicIcon, label: 'c:audio', usable: () => hasMediaDevices() && 'MediaRecorder' in window },
  url: { icon: LinkIcon, label: 'c:link', usable: () => true },
};

const isSource = (plugin: Plugins[number]): plugin is Source => plugin in sources;

/** The sources this browser can use: a phone has no screen capture, and a page outside a secure context no camera. */
export const usableSources = (plugins: Plugins) => plugins.filter(isSource).filter((source) => sources[source].usable());

interface SourceButtonsProps {
  sources: Source[];
  onPick: (source: Source) => void;
  /** `tile` stacks icon and label for a phone's grid; `icon` shows the label as a tooltip. */
  look: 'button' | 'tile' | 'icon';
}

export function SourceButtons({ sources: picked, onPick, look }: SourceButtonsProps) {
  const { t } = useTranslation();

  return picked.map((source) => {
    const { icon: Icon, label } = sources[source];
    if (look === 'icon') {
      return (
        <TooltipButton key={source} toolTipContent={t(label)}>
          <Button variant="ghost" size="icon-sm" onClick={() => onPick(source)}>
            <Icon className="size-4" />
          </Button>
        </TooltipButton>
      );
    }
    return (
      <Button
        key={source}
        variant="outline"
        size={look === 'tile' ? 'auto' : 'sm'}
        className={look === 'tile' ? 'flex-col gap-1.5 px-2 py-3' : undefined}
        onClick={() => onPick(source)}
      >
        <Icon className={look === 'tile' ? 'size-5' : 'size-4'} />
        {t(label)}
      </Button>
    );
  });
}

/** Leads a source's view back to the files. */
export function BackButton({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();

  return (
    <Button variant="ghost" size="sm" className="-ml-2 justify-self-start" onClick={onBack}>
      <ChevronLeftIcon className="size-4" />
      {t('c:back')}
    </Button>
  );
}
