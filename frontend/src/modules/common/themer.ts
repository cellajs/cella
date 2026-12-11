// review status:unreviewed

import { useLayoutEffect } from 'react';
import { appConfig, type Theme } from 'shared';
import { type Contrast, type Mode, uiStore } from '~/modules/ui/ui-store';

const root = window.document.documentElement;

function setModeClass(mode: Mode) {
  root.classList.remove('light', 'dark');
  root.classList.add(mode);
  setThemeColor();
}

/** Writes hex, which every browser parses, from a painted pixel: `fillStyle` keeps an oklch color unconverted. */
function setThemeColor() {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  const canvas = meta && document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!meta || !canvas) return;
  canvas.fillStyle = getComputedStyle(document.body).backgroundColor;
  canvas.fillRect(0, 0, 1, 1);
  const [r, g, b] = canvas.getImageData(0, 0, 1, 1).data;
  meta.content = `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

/** `system` sets no attribute: tailwind.css answers `prefers-contrast: more` itself, even when this never runs. */
function setContrastAttribute(contrast: Contrast) {
  if (contrast === 'more') root.dataset.contrast = 'more';
  else delete root.dataset.contrast;
}

function setBrandColor(theme: Theme) {
  const color = theme === 'none' ? null : appConfig.theme.colors[theme];

  let brandStyleTag = document.getElementById('brand-style');
  if (!brandStyleTag) {
    brandStyleTag = document.createElement('style');
    brandStyleTag.id = 'brand-style';
    document.head.appendChild(brandStyleTag);
  }

  // An empty tag falls back to the CSS default for --brand
  brandStyleTag.innerHTML = color ? `:root { --brand: ${color}; }` : '';
}

export function Themer() {
  // Before paint: the first frame already has the stored appearance.
  useLayoutEffect(() => {
    const { mode, theme, contrast } = uiStore.getState();
    setModeClass(mode);
    setBrandColor(theme);
    setContrastAttribute(contrast);

    const unsubscribe = uiStore.subscribe((state, prev) => {
      if (state.mode !== prev.mode) setModeClass(state.mode);
      if (state.theme !== prev.theme) setBrandColor(state.theme);
      if (state.contrast !== prev.contrast) setContrastAttribute(state.contrast);
    });

    // A store in another tab or same-origin frame updates this store only through a `storage` event
    const onStorage = (event: StorageEvent) => {
      if (event.key === uiStore.persist.getOptions().name) void uiStore.persist.rehydrate();
    };
    window.addEventListener('storage', onStorage);

    return () => {
      unsubscribe();
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return null;
}
