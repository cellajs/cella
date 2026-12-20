// review:unreviewed

import { PauseIcon, PlayIcon, XIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatBytes } from 'shared/utils/format-bytes';
import { getFileKind } from '~/modules/common/file-placeholder';
import { collapseMotion } from '~/modules/common/motion-presets';
import { formatDuration, type MediaFacts, previewKindOf, recordedLevelsOf, useMediaFacts } from '~/modules/common/uploader/queued-media';
import type { CustomUppy, CustomUppyFile } from '~/modules/common/uploader/types';
import { Waveform } from '~/modules/common/waveform';
import { Button } from '~/modules/ui/button';
import { Progress } from '~/modules/ui/progress';
import { cn } from '~/utils/cn';

interface UploadFileRowsProps {
  uppy: CustomUppy;
  files: CustomUppyFile[];
  /** While files upload, rows show progress and take no edits. */
  isUploading: boolean;
  /** Opens a picture or a clip in the preview. */
  onOpen: (file: CustomUppyFile) => void;
}

/** A file's size, kind and, for a recording or a clip, its length. */
const useFileSummary = (file: CustomUppyFile, facts: MediaFacts | null) => {
  const { t } = useTranslation();
  const { label } = getFileKind(file.type, file.name);
  const parts = [formatBytes(file.size ?? 0), t(label)];
  if (facts?.durationSeconds != null) parts.push(formatDuration(facts.durationSeconds));
  return parts.join(' · ');
};

/** A new batch lands on top: each row opens its slot this long after the one above it. */
const landingStaggerSeconds = 0.05;

/** Rows present when the queue first shows stay as they are; a row added later opens its slot and flashes once. */
export function UploadFileRows({ uppy, files, isUploading, onOpen }: UploadFileRowsProps) {
  const listRef = useRef<HTMLUListElement>(null);
  // One recording plays at a time
  const [playingId, setPlayingId] = useState<string | null>(null);
  const firstId = files.at(0)?.id;

  // A batch lands on top, where a scrolled queue would hide it
  useEffect(() => {
    if (firstId) listRef.current?.scrollTo({ top: 0 });
  }, [firstId]);

  return (
    // A row that opens or closes slides the others: each row brings its own gap inside its clip, and the margin takes back the last one's
    <ul ref={listRef} className={cn('-mb-2 flex max-h-80 flex-col overflow-y-auto', !files.length && 'hidden')}>
      <AnimatePresence initial={false}>
        {files.map((file, index) => (
          <motion.li
            key={file.id}
            {...collapseMotion}
            transition={{ ...collapseMotion.transition, delay: Math.min(index, 5) * landingStaggerSeconds }}
            exit={{ ...collapseMotion.exit, transition: collapseMotion.transition }}
            className="shrink-0 overflow-hidden"
          >
            <FileRow
              uppy={uppy}
              file={file}
              isUploading={isUploading}
              onOpen={onOpen}
              playing={playingId === file.id}
              onPlaying={setPlayingId}
              landingDelaySeconds={Math.min(index, 5) * landingStaggerSeconds}
            />
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}

interface FileRowProps {
  uppy: CustomUppy;
  file: CustomUppyFile;
  isUploading: boolean;
  onOpen: (file: CustomUppyFile) => void;
  /** This row holds the queue's player, playing or paused. */
  playing: boolean;
  onPlaying: (fileId: string | null) => void;
  landingDelaySeconds: number;
}

function FileRow({ uppy, file, isUploading, onOpen, playing, onPlaying, landingDelaySeconds }: FileRowProps) {
  const { t } = useTranslation();
  const nameId = useId();
  const audioRef = useRef<HTMLAudioElement>(null);
  const waveRef = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(true);
  const [playedSeconds, setPlayedSeconds] = useState(0);
  const facts = useMediaFacts(file);
  const summary = useFileSummary(file, facts);
  const { icon: Icon } = getFileKind(file.type, file.name);
  const kind = previewKindOf(file);
  const { progress } = file;
  // A file waits for its assembly before its bytes move, and for the encoding after: neither reports a share
  const percent = progress.uploadStarted != null && !progress.postprocess ? (progress.percentage ?? null) : null;
  const poster = kind === 'video' ? facts?.posterUrl : file.preview;
  const levels = recordedLevelsOf(file);
  const duration = facts?.durationSeconds ?? null;

  // The row that holds the player gets the file's bytes; the others keep none
  useEffect(() => {
    const audio = audioRef.current;
    if (!playing || !audio || !(file.data instanceof Blob)) return;
    const url = URL.createObjectURL(file.data);
    audio.src = url;
    void audio.play().catch(() => onPlaying(null));
    return () => {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
    };
  }, [playing, file.data, onPlaying]);

  // Each frame moves a recording's fill: the player reports its time a few times a second
  useEffect(() => {
    const wave = waveRef.current;
    const audio = audioRef.current;
    if (!wave || !levels || !duration) return;
    if (!playing) {
      wave.style.removeProperty('--played');
      return;
    }
    if (paused || !audio) return;
    let frame = 0;
    const draw = () => {
      wave.style.setProperty('--played', String(audio.currentTime / duration));
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [playing, paused, levels, duration]);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!playing || !audio) return onPlaying(file.id);
    if (audio.paused) void audio.play().catch(() => onPlaying(null));
    else audio.pause();
  };

  const slotClass = 'relative flex w-25 shrink-0 items-center justify-center self-stretch overflow-hidden';
  const picture = poster ? (
    // Over the slot: a picture's own height would set the row's
    <img src={poster} alt="" className="absolute inset-0 size-full bg-black object-contain" />
  ) : (
    <Icon className="text-muted-foreground size-5" />
  );

  return (
    <div className="relative mb-2 flex overflow-hidden rounded-md border">
      {/* The landing glow: a row present when the queue first showed starts at its last frame, unlit */}
      <motion.span
        aria-hidden
        className="bg-primary/15 pointer-events-none absolute inset-0"
        initial={{ opacity: 0 }}
        animate={{ opacity: [0, 1, 0] }}
        transition={{ duration: 1.2, delay: 0.2 + landingDelaySeconds, times: [0, 0.2, 1], ease: 'easeOut' }}
      />
      {kind === 'audio' && !isUploading ? (
        <>
          <button
            type="button"
            aria-label={playing && !paused ? t('c:pause') : t('c:play')}
            aria-describedby={nameId}
            className={cn(slotClass, 'bg-muted hover:bg-hover text-foreground focus-effect focus-inset transition-colors')}
            onClick={togglePlay}
          >
            {playing && !paused ? <PauseIcon className="size-5" /> : <PlayIcon className="size-5" />}
          </button>
          {playing && (
            <audio
              ref={audioRef}
              hidden
              onPlay={() => setPaused(false)}
              onPause={() => setPaused(true)}
              onLoadStart={() => setPlayedSeconds(0)}
              onTimeUpdate={(event) => setPlayedSeconds(event.currentTarget.currentTime)}
              onEnded={() => onPlaying(null)}
            />
          )}
        </>
      ) : kind && !isUploading ? (
        <button
          type="button"
          aria-label={t('c:preview')}
          aria-describedby={nameId}
          // The name opens it for the keyboard
          tabIndex={-1}
          className={cn(slotClass, 'bg-muted')}
          data-lands={file.id}
          onClick={() => onOpen(file)}
        >
          {picture}
          {kind === 'video' && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/35">
              <PlayIcon className="size-5 fill-white text-white" />
            </span>
          )}
        </button>
      ) : (
        <div className={cn(slotClass, 'bg-muted')}>{picture}</div>
      )}
      <div className="grid min-h-14 min-w-0 flex-1 grid-cols-1 content-center gap-1 py-2 pr-2 pl-3">
        {/* Every kind the viewer draws opens from its name, a recording too: its slot plays it */}
        {kind && !isUploading ? (
          <button
            type="button"
            id={nameId}
            className="text-foreground link-reveal focus-effect max-w-full justify-self-start truncate rounded-sm text-left text-sm"
            onClick={() => onOpen(file)}
          >
            {file.name}
          </button>
        ) : (
          <p id={nameId} className="text-foreground truncate text-sm">
            {file.name}
          </p>
        )}
        {isUploading ? (
          <Progress className="h-1.5" aria-label={file.name} value={percent} />
        ) : file.error ? (
          <p className="text-destructive text-xs">{file.error}</p>
        ) : levels ? (
          <div ref={waveRef} className="flex items-center gap-3">
            {/* While it plays, the played time stands in the length's place: the bars keep theirs */}
            {duration != null && (
              <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{formatDuration(playing ? playedSeconds : duration)}</span>
            )}
            <Waveform levels={levels} layout="cut" className="h-5 flex-1" barsProps={{ 'data-lands': file.id }} />
          </div>
        ) : playing ? (
          <div className="flex items-center gap-2">
            <Progress className="h-1 flex-1" aria-label={file.name} value={duration ? Math.min(100, (playedSeconds / duration) * 100) : null} />
            <span className="text-muted-foreground text-xs tabular-nums">
              {formatDuration(playedSeconds)}
              {duration != null && ` / ${formatDuration(duration)}`}
            </span>
          </div>
        ) : (
          <p className="text-muted-foreground text-xs">{summary}</p>
        )}
      </div>
      {!isUploading && (
        <Button variant="ghost" size="icon-sm" className="mr-1 self-center" aria-label={t('c:remove')} onClick={() => uppy.removeFile(file.id)}>
          <XIcon />
        </Button>
      )}
    </div>
  );
}
