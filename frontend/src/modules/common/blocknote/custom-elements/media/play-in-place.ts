// review:unreviewed

import { type MouseEvent, type RefObject, useLayoutEffect, useRef } from 'react';
import { mountLinkPlayer } from '~/modules/common/link-player';

const showPlaying = (tile: Element, video: HTMLVideoElement) => {
  video.dataset.view = tile.getAttribute('data-view') ?? '';
  tile.querySelector('.bn-file-tile-face')?.after(video);
  tile.setAttribute('data-view', 'playing');
};

/** Plays a lone video in place of its poster, like the editor's tile. */
const playInPlace = (button: HTMLElement) => {
  const tile = button.closest('.bn-file-tile');
  const src = button.dataset.playSrc;
  if (!tile || !src) return null;
  const video = Object.assign(document.createElement('video'), {
    className: 'bn-file-tile-image',
    src,
    controls: true,
    autoplay: true,
    playsInline: true,
  });
  video.addEventListener(
    'ended',
    () => {
      video.closest('.bn-file-tile')?.setAttribute('data-view', video.dataset.view ?? '');
      video.remove();
    },
    { once: true },
  );
  showPlaying(tile, video);
  video.focus();
  return video;
};

/** Loads a link card's player in place of its picture; a later render shows the picture again. */
const loadPlayerInPlace = (button: HTMLElement) => {
  const tile = button.closest('.bn-file-tile');
  const { playPlayer: src, playTitle: title = '' } = button.dataset;
  if (!tile || !src) return;
  const container = Object.assign(document.createElement('div'), { className: 'bn-file-tile-image' });
  mountLinkPlayer(container, src, title);
  tile.querySelector('.bn-file-tile-face')?.after(container);
  tile.setAttribute('data-view', 'playing');
};

interface PlayingVideo {
  video: HTMLVideoElement;
  /** Whether the video held focus when the HTML last rendered: a render removes it from the page and blurs it. */
  focused: boolean;
}

/**
 * The static render's twin of `LiveTile`'s play state: a click on a `PlayButton` plays its `data-play-src` or loads its `data-play-player` in place.
 * After a render, each playing video moves into its new tile before the browser pauses it for leaving the page.
 */
export function usePlayingInPlace(containerRef: RefObject<HTMLDivElement | null>, html: string) {
  const playingRef = useRef(new Map<string, PlayingVideo>());
  useLayoutEffect(() => {
    for (const [blockId, playing] of playingRef.current) {
      const { video } = playing;
      if (video.isConnected) continue;
      const tile = containerRef.current?.querySelector(`[data-id="${CSS.escape(blockId)}"] .bn-file-tile[data-natural-shape]`);
      if (!tile || video.ended) {
        video.pause();
        playingRef.current.delete(blockId);
        continue;
      }
      showPlaying(tile, video);
      if (playing.focused) video.focus({ preventScroll: true });
    }
  }, [containerRef, html]);

  const start = (button: HTMLElement) => {
    const video = playInPlace(button);
    const blockId = button.closest('[data-id]')?.getAttribute('data-id');
    if (!video || !blockId) return;
    const playing = { video, focused: document.activeElement === video };
    video.addEventListener('focus', () => {
      playing.focused = true;
    });
    // A render blurs the video too: only a blur that leaves it in the page is the person's
    video.addEventListener('blur', () =>
      queueMicrotask(() => {
        if (video.isConnected && document.activeElement !== video) playing.focused = false;
      }),
    );
    playingRef.current.set(blockId, playing);
  };

  /** True when the click was a play or landed on a playing video. */
  const onClick = (event: MouseEvent, target: Element) => {
    const player = target.closest<HTMLElement>('[data-play-player]');
    if (player) {
      event.preventDefault();
      event.stopPropagation();
      loadPlayerInPlace(player);
      return true;
    }
    const play = target.closest<HTMLElement>('[data-play-src]');
    if (play) {
      event.preventDefault();
      event.stopPropagation();
      start(play);
      return true;
    }
    // A video playing in place takes its own clicks, and a card around the render takes none of them
    if (!target.closest('.bn-file-tile[data-view="playing"]')) return false;
    event.stopPropagation();
    return true;
  };
  return { onClick };
}
