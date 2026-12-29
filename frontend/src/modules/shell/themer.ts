// review:unreviewed

import { appConfig, type Theme } from 'shared';
import { isEmbedded } from '~/lib/embedded-context';
import { type Contrast, type Mode, uiStore } from '~/modules/common/ui-store';

const root = document.documentElement;

/** Applies the stored appearance and follows the store, in this tab and others; runs once before the first render. */
export function initThemer() {
  if (isEmbedded) followPlatformMode();
  const { mode, theme, contrast } = uiStore.getState();
  setModeClass(mode);
  setBrandColor(theme);
  setContrastAttribute(contrast);

  uiStore.subscribe((state, prev) => {
    if (state.mode !== prev.mode) setModeClass(state.mode);
    if (state.theme !== prev.theme) setBrandColor(state.theme);
    if (state.contrast !== prev.contrast) setContrastAttribute(state.contrast);
  });

  if (isEmbedded) return;
  // A store in another tab or same-origin frame updates this store only through a `storage` event
  window.addEventListener('storage', (event) => {
    if (event.key === uiStore.persist.getOptions().name) void uiStore.persist.rehydrate();
  });
}

/** The browser hands a frame the color scheme of the platform's iframe element, live: it wins over the mode stored here. */
function followPlatformMode() {
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  const follow = () => uiStore.getState().setMode(dark.matches ? 'dark' : 'light');
  follow();
  dark.addEventListener('change', follow);
}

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

function setBrandColor(theme: Theme) {
  // Null removes it: a theme this browser stored may have left the config since
  const color = theme === 'none' ? null : (appConfig.theme.colors[theme] ?? null);
  root.style.setProperty('--brand', color);
}

/** `system` sets no attribute: tailwind.css handles `prefers-contrast: more` itself, even when this never runs. */
function setContrastAttribute(contrast: Contrast) {
  if (contrast === 'more') root.dataset.contrast = 'more';
  else delete root.dataset.contrast;
}
