// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { PauseIcon, PlayIcon, RotateCcwIcon, RotateCwIcon, Volume2Icon, VolumeXIcon } from 'lucide-react';
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCachedAttachmentKey, waveformQueryOptions } from '~/modules/attachment/query';
import { TooltipButton } from '~/modules/common/tooltip-button';
import { formatDuration } from '~/modules/common/uploader/queued-media';
import { poolLevels, Waveform } from '~/modules/common/waveform';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

const playbackRates = [1, 1.25, 1.5, 2];
const skipSeconds = 10;
const arrowSeconds = 5;

/** Fills the bars up to the played time: they read `--played` from the player. */
const showPlayed = (root: HTMLElement | null, audio: HTMLAudioElement) => {
  if (audio.duration && Number.isFinite(audio.duration)) root?.style.setProperty('--played', String(audio.currentTime / audio.duration));
};

interface RenderAudioProps {
  src: string;
  attachmentId: string;
  /** A recording's levels while this device holds them, one a tenth of a second. */
  recordedLevels?: number[];
  /** The waveform file's URL a share signed for a visitor. */
  waveformUrl?: string;
  /** A slide that is not shown stops playing. */
  active: boolean;
  className: string;
}

/** A player like the recording stage: the time, the waveform as the seek slider, and the controls under it. */
export function RenderAudio({ src, attachmentId, recordedLevels, waveformUrl, active, className }: RenderAudioProps) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  // A recording from a browser tells its length only after a seek to its end
  const seekingEndRef = useRef(false);

  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState(1);
  const [muted, setMuted] = useState(false);

  const waveformKey = useCachedAttachmentKey(attachmentId, 'waveform');
  const waveform = useQuery({ ...waveformQueryOptions(attachmentId, waveformUrl), enabled: !recordedLevels && !!(waveformUrl || waveformKey) });
  const levels = recordedLevels ?? waveform.data;
  const ticks = Math.round(duration * 10);
  // A file without a waveform draws a flat line, a bar a tenth of a second
  const bars = levels ? (ticks && levels.length > ticks ? poolLevels(levels, ticks) : levels) : new Array<number>(ticks).fill(0);

  // Set once the element is committed: a file that loads before the commit sends its events to no handler
  useEffect(() => {
    if (audioRef.current) audioRef.current.src = src;
  }, [src]);

  useEffect(() => {
    if (!active) audioRef.current?.pause();
  }, [active]);

  // Each frame moves the fill: the player reports its time a few times a second
  useEffect(() => {
    const audio = audioRef.current;
    if (!playing || !audio) return;
    let frame = 0;
    const draw = () => {
      showPlayed(rootRef.current, audio);
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const seekTo = (target: number) => {
    const audio = audioRef.current;
    if (!audio || !duration) return;
    audio.currentTime = Math.min(duration, Math.max(0, target));
    setSeconds(audio.currentTime);
    showPlayed(rootRef.current, audio);
  };

  const seekToPointer = (event: PointerEvent<HTMLSpanElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    if (width) seekTo(((event.clientX - left) / width) * duration);
  };

  const keySeconds: Partial<Record<string, number>> = {
    ArrowLeft: seconds - arrowSeconds,
    ArrowDown: seconds - arrowSeconds,
    ArrowRight: seconds + arrowSeconds,
    ArrowUp: seconds + arrowSeconds,
    PageDown: seconds - skipSeconds,
    PageUp: seconds + skipSeconds,
    Home: 0,
    End: duration,
  };

  const seekByKey = (event: KeyboardEvent<HTMLSpanElement>) => {
    const target = keySeconds[event.key];
    if (target === undefined) return;
    event.preventDefault();
    seekTo(target);
  };

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) void audio.play().catch(() => setPlaying(false));
    else audio.pause();
  };

  const nextRate = () => {
    const audio = audioRef.current;
    if (audio) audio.playbackRate = playbackRates[(playbackRates.indexOf(rate) + 1) % playbackRates.length];
  };

  // The renderer's boundary shows the download in its place
  if (failed) throw new Error(`Audio ${attachmentId} did not load`);

  const time = formatDuration(seconds);
  const length = formatDuration(duration);

  return (
    <div ref={rootRef} className={cn('flex flex-col items-center gap-4 sm:gap-6', className)}>
      <audio
        ref={audioRef}
        crossOrigin="anonymous"
        preload="metadata"
        onError={() => setFailed(true)}
        onLoadStart={() => {
          setSeconds(0);
          setDuration(0);
          rootRef.current?.style.removeProperty('--played');
        }}
        onLoadedMetadata={(event) => {
          const audio = event.currentTarget;
          if (Number.isFinite(audio.duration)) return;
          seekingEndRef.current = true;
          audio.currentTime = Number.MAX_SAFE_INTEGER;
        }}
        onDurationChange={(event) => {
          const audio = event.currentTarget;
          if (!Number.isFinite(audio.duration)) return;
          setDuration(audio.duration);
          if (!seekingEndRef.current) return;
          seekingEndRef.current = false;
          audio.currentTime = 0;
        }}
        onTimeUpdate={(event) => {
          if (seekingEndRef.current) return;
          setSeconds(event.currentTarget.currentTime);
          showPlayed(rootRef.current, event.currentTarget);
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onRateChange={(event) => setRate(event.currentTarget.playbackRate)}
        onVolumeChange={(event) => setMuted(event.currentTarget.muted)}
      />
      <div className="flex w-full flex-col items-center justify-center gap-4 max-sm:flex-1">
        <p className="tabular-nums">
          <span className="text-foreground text-2xl font-medium">{time}</span>
          <span className="text-muted-foreground"> / {length}</span>
        </p>
        <Waveform
          levels={bars}
          layout="fit"
          className="h-24 w-full"
          barsProps={{
            role: 'slider',
            tabIndex: 0,
            'aria-label': t('c:playback_position'),
            'aria-valuemin': 0,
            'aria-valuemax': Math.round(duration),
            'aria-valuenow': Math.round(seconds),
            'aria-valuetext': t('c:time_of_length', { time, length }),
            className: 'touch-none cursor-pointer rounded-sm focus-effect',
            onPointerDown: (event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              seekToPointer(event);
            },
            onPointerMove: (event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) seekToPointer(event);
            },
            onKeyDown: seekByKey,
          }}
        />
      </div>
      <div className="flex w-full items-center justify-between sm:justify-center sm:gap-4">
        <Button variant="ghost" className="w-16 tabular-nums" onClick={nextRate}>
          <span className="sr-only">{t('c:playback_speed')}</span>
          {rate}×
        </Button>
        <TooltipButton toolTipContent={t('c:back_10_seconds')} side="top">
          <Button variant="ghost" size="icon" onClick={() => seekTo(seconds - skipSeconds)}>
            <RotateCcwIcon className="size-5" />
          </Button>
        </TooltipButton>
        <Button size="icon" className="size-14 rounded-full" aria-label={playing ? t('c:pause') : t('c:play')} onClick={togglePlay}>
          {playing ? <PauseIcon className="size-6" /> : <PlayIcon className="size-6" />}
        </Button>
        <TooltipButton toolTipContent={t('c:forward_10_seconds')} side="top">
          <Button variant="ghost" size="icon" onClick={() => seekTo(seconds + skipSeconds)}>
            <RotateCwIcon className="size-5" />
          </Button>
        </TooltipButton>
        <TooltipButton toolTipContent={muted ? t('c:unmute') : t('c:mute')} side="top">
          <Button
            variant="ghost"
            size="icon"
            className="w-16"
            onClick={() => {
              if (audioRef.current) audioRef.current.muted = !muted;
            }}
          >
            {muted ? <VolumeXIcon className="size-5" /> : <Volume2Icon className="size-5" />}
          </Button>
        </TooltipButton>
      </div>
    </div>
  );
}
