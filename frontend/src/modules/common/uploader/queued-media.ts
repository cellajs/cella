// review:unreviewed

import { useEffect, useState } from 'react';
import { fileKindOf } from 'shared/file-kind';
import { isTextFile } from '~/modules/common/file-placeholder';
import type { CustomUppyFile } from '~/modules/common/uploader/types';

type PreviewKind = 'image' | 'video' | 'audio' | 'pdf' | 'text';

export interface MediaFacts {
  /** Null when the browser cannot tell. */
  durationSeconds: number | null;
  /** A JPEG data URL of a clip's first frame; null for audio. */
  posterUrl: string | null;
}

/** The kind of preview a queued file has: only a file on this device, of a kind the attachment viewer draws. */
export const previewKindOf = (file: CustomUppyFile): PreviewKind | null => {
  if (!(file.data instanceof Blob)) return null;
  const kind = fileKindOf(file.type, file.name);
  if (kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'pdf') return kind;
  return isTextFile(file.type, file.name) ? 'text' : null;
};

export const formatDuration = (seconds: number) => {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

// A file the browser cannot play may never fire its events
const readTimeoutMs = 5_000;
// Twice the queue slot's width, for a sharp picture on a dense screen
const posterWidthPx = 200;
const noFacts: MediaFacts = { durationSeconds: null, posterUrl: null };

const nextEvent = (element: HTMLMediaElement, type: 'loadedmetadata' | 'timeupdate' | 'seeked') =>
  new Promise<void>((resolve, reject) => {
    element.addEventListener(type, () => resolve(), { once: true });
    element.addEventListener('error', () => reject(element.error), { once: true });
  });

const drawFrame = (video: HTMLVideoElement) => {
  if (!video.videoWidth) return null;
  const canvas = document.createElement('canvas');
  canvas.width = posterWidthPx;
  canvas.height = Math.round((posterWidthPx * video.videoHeight) / video.videoWidth);
  canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.8);
};

const readFacts = async (blob: Blob, kind: 'audio' | 'video'): Promise<MediaFacts> => {
  const element = document.createElement(kind);
  const url = URL.createObjectURL(blob);
  element.muted = true;
  element.preload = 'auto';
  try {
    const loaded = nextEvent(element, 'loadedmetadata');
    element.src = url;
    await loaded;
    // MediaRecorder writes no length into a WebM file: a seek past its end makes the browser find it
    if (element.duration === Number.POSITIVE_INFINITY) {
      const found = nextEvent(element, 'timeupdate');
      element.currentTime = Number.MAX_SAFE_INTEGER;
      await found;
    }
    const durationSeconds = Number.isFinite(element.duration) ? element.duration : null;
    if (!(element instanceof HTMLVideoElement)) return { durationSeconds, posterUrl: null };
    const seeked = nextEvent(element, 'seeked');
    element.currentTime = 0;
    await seeked;
    return { durationSeconds, posterUrl: drawFrame(element) };
  } finally {
    // Without `load()` the element keeps the bytes it read
    element.removeAttribute('src');
    element.load();
    URL.revokeObjectURL(url);
  }
};

const timedOut = () => new Promise<MediaFacts>((resolve) => setTimeout(() => resolve(noFacts), readTimeoutMs));

// Kept as long as the file's data lives: a row and the preview read a file once
const factsByBlob = new WeakMap<Blob, Promise<MediaFacts>>();

const mediaFactsOf = (blob: Blob, kind: 'audio' | 'video') => {
  let facts = factsByBlob.get(blob);
  if (!facts) {
    facts = Promise.race([readFacts(blob, kind).catch(() => noFacts), timedOut()]);
    factsByBlob.set(blob, facts);
  }
  return facts;
};

// The levels a recording drew while it was made, one a tenth of a second: a file from disk has none
const levelsByBlob = new WeakMap<Blob, number[]>();

export const keepRecordedLevels = (blob: Blob, levels: number[]) => {
  if (levels.length) levelsByBlob.set(blob, levels);
};

export const recordedLevelsOf = (file: CustomUppyFile) => (file.data instanceof Blob ? (levelsByBlob.get(file.data) ?? null) : null);

/** A queued recording's or clip's length, and a clip's first frame; null until read and for other files. */
export function useMediaFacts(file: CustomUppyFile): MediaFacts | null {
  const kind = previewKindOf(file);
  const blob = kind === 'audio' || kind === 'video' ? file.data : null;
  const [read, setRead] = useState<{ blob: Blob; facts: MediaFacts } | null>(null);

  useEffect(() => {
    if (!(blob instanceof Blob) || (kind !== 'audio' && kind !== 'video')) return;
    let current = true;
    void mediaFactsOf(blob, kind).then((facts) => {
      if (current) setRead({ blob, facts });
    });
    return () => {
      current = false;
    };
  }, [blob, kind]);

  return read && read.blob === blob ? read.facts : null;
}
