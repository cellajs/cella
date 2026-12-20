// review:unreviewed

import { CameraIcon, FolderOpenIcon, LinkIcon, MicIcon, MonitorIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import type { TKey } from '~/lib/i18n-locales';
import type { IconComponent } from '~/modules/common/icons/types';
import type { Plugins } from '~/modules/common/uploader/types';
import { SegmentedControl, SegmentedControlItem } from '~/modules/ui/segmented-control';

/** A place a file comes from other than the device's files, each with a view of its own. */
export type Source = Exclude<Plugins[number], 'image-editor'>;

/** The view the upload panel shows above its queue. */
export type SourceView = 'files' | Source;

const hasMediaDevices = () => 'mediaDevices' in navigator;

const sources: Record<Source, { icon: IconComponent; label: TKey; usable: (isMobile: boolean) => boolean }> = {
  webcam: { icon: CameraIcon, label: 'c:camera', usable: hasMediaDevices },
  'screen-capture': {
    icon: MonitorIcon,
    label: 'c:screen',
    usable: (isMobile) => !isMobile && hasMediaDevices() && 'getDisplayMedia' in navigator.mediaDevices,
  },
  audio: { icon: MicIcon, label: 'c:audio', usable: () => hasMediaDevices() && 'MediaRecorder' in window },
  url: { icon: LinkIcon, label: 'c:link', usable: () => true },
};

const views: Record<SourceView, { icon: IconComponent; label: TKey }> = { files: { icon: FolderOpenIcon, label: 'c:file_other' }, ...sources };

const isSource = (plugin: Plugins[number]): plugin is Source => plugin in sources;

/** The sources this browser can use: a phone gets no screen capture, and a page outside a secure context no camera. */
export const useUsableSources = (plugins: Plugins) => {
  const isMobile = useBreakpointBelow('sm');
  return plugins.filter(isSource).filter((source) => sources[source].usable(isMobile));
};

interface SourcePickerProps {
  sources: Source[];
  value: SourceView;
  /** Absent while Uppy starts: the sources then wait disabled. */
  onValueChange?: (value: SourceView) => void;
}

/** Files first, then each source; a phone stacks each icon above its label. */
export function SourcePicker({ sources: usable, value, onValueChange }: SourcePickerProps) {
  const { t } = useTranslation();

  return (
    <SegmentedControl
      aria-label={t('c:add_from')}
      className="w-full max-sm:h-14"
      value={value}
      onValueChange={onValueChange}
      disabled={!onValueChange}
    >
      {(['files', ...usable] satisfies SourceView[]).map((view) => {
        const { icon: Icon, label } = views[view];
        return (
          <SegmentedControlItem key={view} value={view} className="min-w-0 flex-1 max-sm:flex-col max-sm:gap-1 max-sm:px-1 max-sm:text-xs">
            <Icon className="max-sm:size-5" />
            <span className="max-w-full truncate">{t(label)}</span>
          </SegmentedControlItem>
        );
      })}
    </SegmentedControl>
  );
}
