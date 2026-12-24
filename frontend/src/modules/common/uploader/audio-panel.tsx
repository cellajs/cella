// review:unreviewed

import { MicIcon, MicOffIcon, SquareIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { uiStore } from '~/modules/common/ui-store';
import { formatDuration, keepRecordedLevels } from '~/modules/common/uploader/queued-media';
import { SourceStage } from '~/modules/common/uploader/source-stage';
import type { CustomUppy } from '~/modules/common/uploader/types';
import { useAudioRecorder, useHeardLevels } from '~/modules/common/uploader/use-audio-recorder';
import { useMicrophone } from '~/modules/common/uploader/use-microphone';
import { Button } from '~/modules/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/modules/ui/select';
import { cn } from '~/utils/cn';

// A recording that stays below this level for `quietTicks` gets the hint
const quietLevel = 0.3;
const quietTicks = 30;
/** Twelve seconds of the live waveform: enough to fill a desktop's stage. */
const liveBars = 120;
/** The source Uppy gives each recording. */
const audioSource = 'Audio';

/** Records audio from the microphone, which opens with the view; each recording joins the queue as it stops. */
export function AudioPanel({ uppy, hasFiles }: { uppy: CustomUppy; hasFiles: boolean }) {
  const { t } = useTranslation();
  const isMobile = useBreakpointBelow('sm');
  const { microphone, failed, inputs, retry } = useMicrophone();

  // `addFiles` reports a rejected file through Uppy's info messages, where `addFile` would throw
  const { recording, seconds, levels, start, stop } = useAudioRecorder((blob, recorded) => {
    keepRecordedLevels(blob, recorded);
    const extension = blob.type.split(/[/;]/)[1];
    uppy.addFiles([{ source: audioSource, name: `recording-${Date.now()}.${extension}`, type: blob.type, data: blob }]);
  });
  // The waveform rolls what the microphone hears until a recording starts
  const heard = useHeardLevels(recording ? null : microphone, liveBars);

  if (failed) {
    const retryButton = (
      <Button variant="outline" onClick={retry}>
        {t('c:try_again')}
      </Button>
    );
    if (!hasFiles) {
      return (
        <SourceStage icon={MicOffIcon}>
          <p role="alert" className="text-muted-foreground max-w-80 text-sm">
            {t('c:microphone_denied.text')}
          </p>
          {retryButton}
        </SourceStage>
      );
    }
    return (
      <div className="bg-muted flex items-center gap-3 rounded-md p-3">
        <p role="alert" className="text-muted-foreground flex-1 text-sm">
          {t('c:microphone_denied.text')}
        </p>
        {retryButton}
      </div>
    );
  }

  if (recording) {
    const recent = levels.slice(-quietTicks);
    const quiet = recent.length === quietTicks && recent.every((level) => level < quietLevel);
    const muted = quiet && recent.every((level) => level === 0);
    const stopButton = (
      <Button variant="outline" className={cn(!hasFiles && 'max-sm:flex-1')} onClick={stop}>
        <SquareIcon />
        {t(isMobile ? 'c:stop' : 'c:stop_recording')}
      </Button>
    );
    const hint = (
      <div role="status">
        {quiet && (
          <p className={cn('text-foreground-soft flex items-start gap-2 text-sm', hasFiles && 'mt-3')}>
            <MicOffIcon className="text-warning mt-0.5 size-4" />
            {t(muted ? 'c:microphone_muted' : 'c:no_sound_yet')}
          </p>
        )}
      </div>
    );

    if (!hasFiles) {
      return (
        <SourceStage controls={<div className="flex justify-end">{stopButton}</div>}>
          <span className="flex items-center gap-3">
            <span className="bg-destructive size-3 animate-pulse rounded-full motion-reduce:animate-none" />
            <span className="text-foreground text-2xl font-medium tabular-nums" role="timer">
              {formatDuration(seconds)}
            </span>
          </span>
          <LiveWaveform levels={levels} className="h-24 w-full" />
          {hint}
        </SourceStage>
      );
    }
    return (
      <div className="bg-muted flex flex-col justify-center rounded-md p-3">
        <div className="flex items-center gap-3">
          <span className="flex shrink-0 items-center gap-3">
            <span className="bg-destructive mx-1 size-2.5 shrink-0 animate-pulse rounded-full motion-reduce:animate-none" />
            <span className="text-foreground text-sm font-medium tabular-nums" role="timer">
              {formatDuration(seconds)}
            </span>
          </span>
          <LiveWaveform levels={levels} className="h-8 flex-1" />
          {stopButton}
        </div>
        {hint}
      </div>
    );
  }

  const startLabel = t(isMobile ? 'c:record' : 'c:start_recording');
  const startClass = cn('ml-auto', !hasFiles && 'max-sm:flex-1');
  const startButton = microphone ? (
    <Button className={startClass} onClick={() => start(microphone)}>
      {startLabel}
    </Button>
  ) : (
    <Button className={startClass} loading>
      {startLabel}
    </Button>
  );
  const microphoneValue = microphone?.deviceId ?? null;

  if (!hasFiles) {
    return (
      <SourceStage
        controls={
          <div className="flex items-center gap-2">
            <MicrophonePicker inputs={inputs} value={microphoneValue} />
            {startButton}
          </div>
        }
      >
        <LiveWaveform levels={heard} listening className="h-24 w-full" />
      </SourceStage>
    );
  }

  return (
    <div className="bg-muted flex items-center gap-3 rounded-md p-3">
      <MicrophonePicker inputs={inputs} value={microphoneValue} />
      <LiveWaveform levels={heard} listening className="h-8 flex-1" />
      {startButton}
    </div>
  );
}

/** A menu of the browser's inputs when it has two or more, else the one input's name; a phone shows no name. */
function MicrophonePicker({ inputs, value }: { inputs: MediaDeviceInfo[]; value: string | null }) {
  const { t } = useTranslation();
  const isMobile = useBreakpointBelow('sm');
  // A browser labels its inputs only once the page may use one
  const items = inputs.map((input) => ({ value: input.deviceId, label: input.label || t('c:microphone') }));

  if (items.length < 2) {
    return (
      <p className="text-muted-foreground flex min-w-0 items-center gap-2 text-sm">
        <MicIcon className="size-4" />
        {!isMobile && <span className="truncate">{items.at(0)?.label ?? t('c:microphone')}</span>}
      </p>
    );
  }
  return (
    <Select items={items} value={value} onValueChange={(deviceId) => uiStore.getState().setMicrophoneId(deviceId)}>
      <SelectTrigger aria-label={t('c:microphone')} className="max-w-64 min-w-0">
        <MicIcon />
        {!isMobile && <SelectValue className="flex-1 truncate" />}
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

interface LiveWaveformProps {
  levels: number[];
  /** Grey bars: the microphone is heard, nothing records. */
  listening?: boolean;
  className: string;
}

/** The levels so far, newest on the right; older ones fade out on the left. */
function LiveWaveform({ levels, listening = false, className }: LiveWaveformProps) {
  const first = Math.max(0, levels.length - liveBars);
  const bars = levels.slice(first).map((level, offset) => ({ tick: first + offset, level }));

  return (
    <span
      aria-hidden
      // A drop's frame leaves a recording that runs in sight
      data-live-source={listening ? undefined : audioSource}
      className={cn(
        'flex min-w-0 items-center justify-end gap-[2px] overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_18%)]',
        className,
      )}
    >
      {bars.map((bar) => (
        <span
          key={bar.tick}
          className={cn(
            'w-[3px] shrink-0 rounded-full',
            listening ? 'bg-muted-foreground/50' : bar.level < quietLevel ? 'bg-muted-foreground' : 'bg-foreground',
          )}
          style={{ height: `${Math.max(bar.level * 100, 8)}%` }}
        />
      ))}
    </span>
  );
}
