// review:unreviewed

import type { RequestContext } from '#/core/context';

/** A browser as `parseDevice` reads it: fixed labels, null where the headers do not tell. */
export interface RequestDevice {
  name: string | null;
  type: 'mobile' | 'desktop';
  os: string | null;
  browser: string | null;
}

/** Raw low-entropy client hint headers Chromium sends on every HTTPS request: Sec-CH-UA, -Mobile and -Platform. */
export interface ClientHints {
  brands?: string;
  mobile?: string;
  platform?: string;
}

// First match wins: Edge, Opera and Samsung Internet extend a Chrome UA, which contains "Safari/".
const browserPatterns: [RegExp, string][] = [
  [/\bEdg(?:e|A|iOS)?\//, 'Edge'],
  [/\b(?:OPR|OPiOS|OPT)\//, 'Opera'],
  [/\bSamsungBrowser\//, 'Samsung Internet'],
  [/\bYaBrowser\//, 'Yandex'],
  [/\bVivaldi\//, 'Vivaldi'],
  [/\b(?:Firefox|FxiOS)\//, 'Firefox'],
  [/; wv\)/, 'Android WebView'],
  [/\b(?:CriOS|Chrome|Chromium)\//, 'Chrome'],
  [/\bVersion\/[\d.]+.*\bSafari\//, 'Safari'],
];

// iPhone UAs contain "like Mac OS X" and Android UAs contain "Linux", so the specific patterns come first.
const osPatterns: [RegExp, string][] = [
  [/\b(?:iPhone|iPod)\b/, 'iOS'],
  [/\biPad\b/, 'iPadOS'],
  [/\bAndroid\b/, 'Android'],
  [/\bCrOS\b/, 'ChromeOS'],
  [/\bWindows\b/, 'Windows'],
  [/\bMac OS X\b/, 'macOS'],
  [/\b(?:Linux|X11)\b/, 'Linux'],
];

// Sec-CH-UA lists the browser's brand beside "Chromium" and a made-up brand; only these hints tell Brave apart.
const hintBrands: [string, string][] = [
  ['Microsoft Edge', 'Edge'],
  ['Opera', 'Opera'],
  ['Brave', 'Brave'],
  ['Samsung Internet', 'Samsung Internet'],
  ['Android WebView', 'Android WebView'],
  ['Google Chrome', 'Chrome'],
];

const hintPlatforms = new Map([
  ['Android', 'Android'],
  ['Chrome OS', 'ChromeOS'],
  ['Chromium OS', 'ChromeOS'],
  ['Linux', 'Linux'],
  ['macOS', 'macOS'],
  ['Windows', 'Windows'],
]);

const firstMatch = (ua: string, patterns: [RegExp, string][]) => patterns.find(([pattern]) => pattern.test(ua))?.[1] ?? null;

/** The model an Android UA names; reduced Chrome UAs send "K" in that slot, Firefox "Mobile" or "Tablet". */
const androidModel = (ua: string) => {
  const model = /\bAndroid [\d.]+; ([^;)]+?)(?: Build\/[^;)]*)?[;)]/.exec(ua)?.[1]?.trim();
  if (!model || model.length > 40 || /^(?:K|wv|Mobile|Tablet|rv:.*)$/.test(model)) return null;
  return model;
};

/** Device name, type, OS and browser; every value but the length-capped Android model is a fixed label. */
export const parseDevice = (userAgent: string | undefined, hints: ClientHints = {}): RequestDevice => {
  const ua = (userAgent ?? '').slice(0, 500);
  const platform = hints.platform?.trim().replace(/^"|"$/g, '');

  const os = (platform && hintPlatforms.get(platform)) || firstMatch(ua, osPatterns);
  const browser = hintBrands.find(([brand]) => hints.brands?.includes(`"${brand}"`))?.[1] ?? firstMatch(ua, browserPatterns);
  const mobile = hints.mobile === '?1' || (hints.mobile !== '?0' && /\b(?:Mobi|iPhone|iPod)/.test(ua) && !/\b(?:iPad|Tablet)\b/.test(ua));
  const apple = /\b(iPhone|iPad|iPod|Macintosh)\b/.exec(ua)?.[1];

  return { name: apple ? `Apple ${apple}` : androidModel(ua), type: mobile ? 'mobile' : 'desktop', os, browser };
};

/** The requesting device, from its User-Agent header and Chromium's client hints. */
export const requestDevice = (ctx: RequestContext) =>
  parseDevice(ctx.req.header('User-Agent'), {
    brands: ctx.req.header('Sec-CH-UA'),
    mobile: ctx.req.header('Sec-CH-UA-Mobile'),
    platform: ctx.req.header('Sec-CH-UA-Platform'),
  });

/** A device in the four columns the session and passkey tables share. */
export const deviceColumns = (device: RequestDevice) => ({
  deviceName: device.name,
  deviceType: device.type,
  deviceOs: device.os,
  browser: device.browser,
});
