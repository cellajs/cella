// review:unreviewed

import { useUppyEvent } from '@uppy/react';
import { animate, useReducedMotion } from 'motion/react';
import type { RefObject } from 'react';
import type { CustomUppy } from '~/modules/common/uploader/types';

const foldSeconds = 0.26;
const travelSeconds = 0.4;

/** A still copy of a source's waveform or picture: a video becomes `picture`, else the frame it shows. */
const ghostOf = (origin: HTMLElement, picture: string | null) => {
  const ghost = origin.cloneNode(true);
  if (!(ghost instanceof HTMLElement)) return null;
  // A capture's video is found by its id
  for (const element of [ghost, ...ghost.querySelectorAll('[id]')]) element.removeAttribute('id');
  const video = origin.querySelector('video');
  const copy = ghost.querySelector('video');
  if (!video || !copy) return ghost;
  if (picture) {
    copy.replaceWith(Object.assign(document.createElement('img'), { src: picture, alt: '', className: copy.className }));
  } else if (video.videoWidth) {
    const canvas = Object.assign(document.createElement('canvas'), { width: video.videoWidth, height: video.videoHeight, className: copy.className });
    canvas.getContext('2d')?.drawImage(video, 0, 0);
    // The frame is drawn as the camera sends it: the copy mirrors it as the live picture does
    const mirrored = copy.getAttribute('data-uppy-mirrored');
    if (mirrored) canvas.setAttribute('data-uppy-mirrored', mirrored);
    copy.replaceWith(canvas);
  }
  return ghost;
};

/** Where an element draws: from its first child's left to its last one's right, as a waveform's bars sit in its box. */
const extentOf = (element: HTMLElement) => {
  const box = element.getBoundingClientRect();
  const drawn = [...element.children].map((child) => child.getBoundingClientRect()).filter(({ width }) => width > 0);
  if (!drawn.length) return box;
  const left = Math.max(box.left, Math.min(...drawn.map((rect) => rect.left)));
  const right = Math.min(box.right, Math.max(...drawn.map((rect) => rect.right)));
  return new DOMRect(left, box.top, right - left, box.height);
};

/**
 * Shrinks the band from the stage's height to its own, as if the stage folds into it.
 * The queue's actions show at once: the band starts lower by what they would add to the dialog, which keeps its height.
 */
const fold = (band: HTMLElement, stageHeight: number, dialog: HTMLElement | null, dialogHeight: number) => {
  const bandHeight = band.offsetHeight;
  band.style.height = `${stageHeight}px`;
  const from = stageHeight - (dialog ? Math.max(0, dialog.offsetHeight - dialogHeight) : 0);
  if (bandHeight >= from) {
    band.style.removeProperty('height');
    return;
  }
  band.style.overflow = 'hidden';
  animate(
    band,
    { height: [`${from}px`, `${bandHeight}px`] },
    {
      duration: foldSeconds,
      ease: 'easeInOut',
      onComplete: () => {
        band.style.removeProperty('height');
        band.style.removeProperty('overflow');
      },
    },
  );
};

/** Moves `ghost` from `from` to wherever `target` is in each frame, which a fold or a scroll may still move, then shows the target. */
const travel = (flights: HTMLElement, ghost: HTMLElement, from: DOMRect, target: HTMLElement, onEnd: () => void) => {
  const start = flights.getBoundingClientRect();
  const left = from.left - start.left;
  const top = from.top - start.top;
  Object.assign(ghost.style, {
    position: 'absolute',
    left: `${left}px`,
    top: `${top}px`,
    width: `${from.width}px`,
    height: `${from.height}px`,
    margin: '0',
    transformOrigin: '0 0',
  });
  flights.append(ghost);
  target.style.opacity = '0';

  animate(0, 1, {
    duration: travelSeconds,
    ease: 'easeInOut',
    onUpdate: (progress) => {
      const box = flights.getBoundingClientRect();
      const to = target.getBoundingClientRect();
      const x = (to.left - box.left - left) * progress;
      const y = (to.top - box.top - top) * progress;
      const scaleX = 1 + (to.width / from.width - 1) * progress;
      const scaleY = 1 + (to.height / from.height - 1) * progress;
      ghost.style.transform = `translate(${x}px, ${y}px) scale(${scaleX}, ${scaleY})`;
      // The last stretch hands over: the copy fades out as the row's own fades in
      const handover = Math.max(0, (progress - 0.6) / 0.4);
      ghost.style.opacity = String(1 - handover);
      target.style.opacity = String(handover);
    },
    onComplete: () => {
      ghost.remove();
      target.style.removeProperty('opacity');
      onEnd();
    },
  });
};

/**
 * Shows where a batch goes as it joins the queue: the first folds the source's stage into its band,
 * and a file the shown source made travels from it into its row.
 * A source marks what it records or captures with `data-live-source`, its Uppy source name; a row marks where its file lands with `data-lands`.
 */
export function useQueueLanding(uppy: CustomUppy, slotRef: RefObject<HTMLDivElement | null>, flightsRef: RefObject<HTMLDivElement | null>) {
  const reducedMotion = useReducedMotion();

  useUppyEvent(uppy, 'files-added', (added) => {
    const slot = slotRef.current;
    const flights = flightsRef.current;
    const first = added.at(0);
    if (reducedMotion || !slot || !flights || !first) return;

    // Uppy reports the batch before React draws it: the source still shows what it made
    const stage = Object.keys(uppy.getState().files).length === added.length ? slot.firstElementChild : null;
    const stageHeight = stage instanceof HTMLElement ? stage.offsetHeight : 0;
    const dialog = slot.closest<HTMLElement>('[role="dialog"]');
    const dialogHeight = dialog?.offsetHeight ?? 0;
    const origin = added.length === 1 && first.source ? slot.querySelector<HTMLElement>(`[data-live-source="${first.source}"]`) : null;
    const from = origin && extentOf(origin);
    // A camera adds its photo before the live picture shows a frame again
    const picture = origin && first.data instanceof Blob && first.type.startsWith('image/') ? URL.createObjectURL(first.data) : null;
    const release = () => {
      if (picture) URL.revokeObjectURL(picture);
    };
    const ghost = origin && from?.width && from.height ? ghostOf(origin, picture) : null;

    requestAnimationFrame(() => {
      const band = slot.firstElementChild;
      if (stageHeight && band instanceof HTMLElement) fold(band, stageHeight, dialog, dialogHeight);
      const target = flights.parentElement?.querySelector<HTMLElement>(`[data-lands="${first.id}"]`);
      if (ghost && from && target) travel(flights, ghost, from, target, release);
      else release();
    });
  });
}
