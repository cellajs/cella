// review status:unreviewed

import { MicIcon, SquareIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toaster } from '~/modules/common/toaster/toaster';
import type { CustomUppy } from '~/modules/common/uploader/types';
import { BackButton } from '~/modules/common/uploader/upload-sources';
import { useAudioRecorder } from '~/modules/common/uploader/use-audio-recorder';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

const formatDuration = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** Records audio from the microphone; the upload panel leaves this view once the recording is in. */
export function AudioPanel({ uppy, onBack }: { uppy: CustomUppy; onBack: () => void }) {
  const { t } = useTranslation();
  const { isRecording, seconds, recording, start, stop, discard } = useAudioRecorder();

  const record = () => start().catch(() => toaster.error(t('c:microphone_denied.text')));

  // `addFiles` reports a refused file through Uppy's info messages, where `addFile` would throw
  const addRecording = (blob: Blob) => {
    const extension = blob.type.split(/[/;]/)[1];
    uppy.addFiles([{ source: 'Audio', name: `recording-${Date.now()}.${extension}`, type: blob.type, data: blob }]);
  };

  return (
    <div className="grid gap-4">
      <BackButton onBack={onBack} />
      <div className="bg-muted flex aspect-video flex-col items-center justify-center gap-3 rounded-md p-6">
        {recording ? (
          // biome-ignore lint/a11y/useMediaCaption: the person hears back what they just recorded
          <audio controls src={recording.url} className="w-full max-w-sm" />
        ) : (
          <>
            <MicIcon className={cn('size-10', isRecording ? 'text-destructive' : 'text-muted-foreground')} />
            <p className="text-foreground text-2xl tabular-nums">{formatDuration(seconds)}</p>
          </>
        )}
      </div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {recording && (
          <>
            <Button variant="ghost" onClick={discard}>
              {t('c:discard')}
            </Button>
            <Button onClick={() => addRecording(recording.blob)}>{t('c:use_recording')}</Button>
          </>
        )}
        {!recording && isRecording && (
          <Button variant="destructive" onClick={stop}>
            <SquareIcon className="size-4" />
            {t('c:stop_recording')}
          </Button>
        )}
        {!recording && !isRecording && (
          <Button onClick={record}>
            <span className="bg-destructive size-2.5 rounded-full" />
            {t('c:start_recording')}
          </Button>
        )}
      </div>
    </div>
  );
}
