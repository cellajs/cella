// review:unreviewed

import { useScreenCapture, useWebcam } from '@uppy/react';
import type { WebcamStatus } from '@uppy/webcam';
import { SquareIcon } from 'lucide-react';
import { type ComponentProps, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import type { TKey } from '~/lib/i18n-locales';
import type { CustomUppy } from '~/modules/common/uploader/types';
import { BackButton } from '~/modules/common/uploader/upload-sources';
import { Button } from '~/modules/ui/button';

interface ButtonProps {
  type: 'button';
  onClick: () => void;
  disabled: boolean;
}

interface CaptureControls {
  status: WebcamStatus;
  /** A recording, not a still, is captured. */
  hasVideo: boolean;
  canRecord: boolean;
  stillLabel: TKey;
  start: () => void;
  stop: () => void;
  getVideoProps: () => ComponentProps<'video'>;
  getStillButtonProps: () => ButtonProps;
  getRecordButtonProps: () => ButtonProps;
  getStopRecordingButtonProps: () => ButtonProps;
  getSubmitButtonProps: () => ButtonProps;
  getDiscardButtonProps: () => ButtonProps;
}

// The upload panel leaves this view on `file-added`: a callback here would rebuild the controller on each render
const onSubmit = () => {};

export function CameraPanel({ uppy, onBack }: { uppy: CustomUppy; onBack: () => void }) {
  const plugin = uppy.getPlugin('Webcam');
  if (!plugin) throw new Error('Webcam plugin is not registered');
  const webcam = useWebcam({ onSubmit });
  const { isRecording, recordedVideo, capturedSnapshot, cameraReady, cameraError } = webcam.state;
  // The plugin's own `getStatus`, from the snapshot: the compiler would keep a call's first result
  const status = isRecording ? 'recording' : recordedVideo || capturedSnapshot ? 'captured' : cameraReady ? 'ready' : cameraError ? 'error' : 'init';

  return (
    <CaptureView
      onBack={onBack}
      controls={{
        ...webcam,
        status,
        hasVideo: recordedVideo !== null,
        canRecord: plugin.opts.modes.some((mode) => mode.startsWith('video')),
        stillLabel: 'c:take_photo',
        getStillButtonProps: webcam.getSnapshotButtonProps,
      }}
    />
  );
}

export function ScreenPanel({ onBack }: { onBack: () => void }) {
  const screen = useScreenCapture();

  return (
    <CaptureView
      onBack={onBack}
      controls={{
        ...screen,
        status: screen.state.status,
        hasVideo: screen.state.recordedVideo !== null,
        canRecord: true,
        stillLabel: 'c:take_screenshot',
        getStillButtonProps: screen.getScreenshotButtonProps,
      }}
    />
  );
}

function CaptureView({ controls, onBack }: { controls: CaptureControls; onBack: () => void }) {
  const { t } = useTranslation();
  const { status, hasVideo, canRecord, stillLabel, start, stop } = controls;

  useEffect(() => {
    start();
    return stop;
  }, [start, stop]);

  return (
    <div className="grid gap-4">
      <BackButton onBack={onBack} />
      <div className="bg-muted relative flex aspect-video items-center justify-center overflow-hidden rounded-md">
        {/* The props carry the element id the controller finds the video by */}
        <video {...controls.getVideoProps()} className="size-full object-contain data-[uppy-mirrored=true]:-scale-x-100" />
        {status === 'error' && (
          <p role="alert" className="text-muted-foreground absolute inset-x-6 text-center text-sm">
            {t('c:capture_failed.text')}
          </p>
        )}
      </div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {status === 'captured' && (
          <>
            <Button variant="ghost" {...controls.getDiscardButtonProps()}>
              {t('c:retake')}
            </Button>
            <Button {...controls.getSubmitButtonProps()}>{t(hasVideo ? 'c:use_video' : 'c:use_image')}</Button>
          </>
        )}
        {status === 'recording' && (
          <Button variant="destructive" {...controls.getStopRecordingButtonProps()}>
            <SquareIcon />
            {t('c:stop_recording')}
          </Button>
        )}
        {status !== 'captured' && status !== 'recording' && (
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
    </div>
  );
}
