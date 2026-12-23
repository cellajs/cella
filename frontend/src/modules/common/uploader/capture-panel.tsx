// review:unreviewed

import { useScreenCapture, useWebcam } from '@uppy/react';
import type { WebcamStatus } from '@uppy/webcam';
import { CameraOffIcon, MonitorIcon, MonitorOffIcon, SquareIcon } from 'lucide-react';
import { type ComponentProps, useEffect, useEffectEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TKey } from '~/lib/i18n-locales';
import type { IconComponent } from '~/modules/common/icons/types';
import { takesVideo } from '~/modules/common/uploader/helpers/uppy-helpers';
import type { CustomUppy } from '~/modules/common/uploader/types';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

interface ButtonProps {
  type: 'button';
  onClick: () => void;
  disabled: boolean;
}

interface CaptureControls {
  kind: 'camera' | 'screen';
  /** The plugin's id, which Uppy gives as the source of each capture. */
  source: string;
  status: WebcamStatus;
  canRecord: boolean;
  stillLabel: TKey;
  start: () => void;
  stop: () => void;
  /** Puts the capture in the queue and shows the live picture again, ready for the next. */
  addCapture: () => void;
  getVideoProps: () => ComponentProps<'video'>;
  getStillButtonProps: () => ButtonProps;
  getRecordButtonProps: () => ButtonProps;
  getStopRecordingButtonProps: () => ButtonProps;
}

export function CameraPanel({ uppy, hasFiles }: { uppy: CustomUppy; hasFiles: boolean }) {
  const plugin = uppy.getPlugin('Webcam');
  if (!plugin) throw new Error('Webcam plugin is not registered');
  const webcam = useWebcam();
  const { isRecording, recordedVideo, capturedSnapshot, cameraReady, cameraError } = webcam.state;
  // The plugin's own `getStatus`, from the snapshot: the compiler would keep a call's first result
  const status = isRecording ? 'recording' : recordedVideo || capturedSnapshot ? 'captured' : cameraReady ? 'ready' : cameraError ? 'error' : 'init';

  return (
    <CaptureView
      controls={{
        ...webcam,
        kind: 'camera',
        source: plugin.id,
        status,
        canRecord: plugin.opts.modes.some((mode) => mode.startsWith('video')),
        stillLabel: 'c:take_photo',
        addCapture: () => {
          plugin.submit();
          plugin.discardRecordedMedia();
        },
        getStillButtonProps: webcam.getSnapshotButtonProps,
      }}
      hasFiles={hasFiles}
    />
  );
}

export function ScreenPanel({ uppy, hasFiles }: { uppy: CustomUppy; hasFiles: boolean }) {
  const plugin = uppy.getPlugin('ScreenCapture');
  if (!plugin) throw new Error('ScreenCapture plugin is not registered');
  const screen = useScreenCapture();

  return (
    <CaptureView
      controls={{
        ...screen,
        kind: 'screen',
        source: plugin.id,
        status: screen.state.status,
        canRecord: takesVideo(uppy),
        stillLabel: 'c:take_screenshot',
        addCapture: () => {
          plugin.submit();
          plugin.discardRecordedMedia();
        },
        getStillButtonProps: screen.getScreenshotButtonProps,
      }}
      hasFiles={hasFiles}
    />
  );
}

/** The card in place of the picture when no stream runs, by what ended it. */
const startCards = {
  camera: { icon: CameraOffIcon, title: 'c:camera_failed', text: 'c:camera_failed.text', action: 'c:try_again' },
  'screen-error': { icon: MonitorIcon, title: 'c:no_screen_chosen', text: null, action: 'c:choose_screen' },
  'screen-ended': { icon: MonitorOffIcon, title: 'c:sharing_stopped', text: null, action: 'c:share_again' },
} as const satisfies Record<string, { icon: IconComponent; title: TKey; text: TKey | null; action: TKey }>;

/** A capture joins the queue as it is taken and the stream stays on: one that fails or ends shows a card that starts it again. */
function CaptureView({ controls, hasFiles }: { controls: CaptureControls; hasFiles: boolean }) {
  const { t } = useTranslation();
  const { kind, status, canRecord, stillLabel, start, stop } = controls;
  const addCapture = useEffectEvent(controls.addCapture);
  // A stream back at `init` after it ran has ended; before, it is still starting
  const [hasRun, setHasRun] = useState(false);
  if (!hasRun && (status === 'ready' || status === 'recording' || status === 'captured')) setHasRun(true);
  const cause = status === 'error' ? 'error' : status === 'init' && hasRun ? 'ended' : null;
  const card = cause && (kind === 'camera' ? startCards.camera : startCards[`screen-${cause}`]);

  useEffect(() => {
    start();
    return stop;
  }, [start, stop]);

  useEffect(() => {
    if (status === 'captured') addCapture();
  }, [status]);

  const restart = () => {
    setHasRun(false);
    start();
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Until the first file a phone's picture fills the screen, its buttons at the foot */}
      <div
        // A drop's frame leaves a live picture in sight
        data-live-source={card ? undefined : controls.source}
        className={cn('bg-muted relative aspect-video overflow-hidden rounded-md', !hasFiles && 'max-sm:aspect-auto max-sm:flex-1')}
      >
        {/* The props carry the element id the controller finds the video by: the card covers the element, never replaces it */}
        <video {...controls.getVideoProps()} className="absolute inset-0 size-full object-contain data-[uppy-mirrored=true]:-scale-x-100" />
        {card && (
          <div className="bg-muted absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
            <card.icon className="text-muted-foreground size-6" />
            <p role="alert" className="mt-1 text-sm font-medium">
              {t(card.title)}
            </p>
            {card.text && <p className="text-muted-foreground max-w-80 text-sm">{t(card.text)}</p>}
            <Button variant="outline" size="sm" className="mt-2" onClick={restart}>
              {t(card.action)}
            </Button>
          </div>
        )}
      </div>
      {!card && (
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {status === 'recording' ? (
            <Button variant="outline" {...controls.getStopRecordingButtonProps()}>
              <SquareIcon />
              {t('c:stop_recording')}
            </Button>
          ) : (
            <>
              {canRecord && (
                <Button variant="outline" {...controls.getRecordButtonProps()}>
                  <span className="bg-destructive size-2.5 rounded-full" />
                  {t('c:record_video')}
                </Button>
              )}
              <Button {...controls.getStillButtonProps()}>{t(stillLabel)}</Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
