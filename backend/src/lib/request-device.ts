// review:unreviewed

import type { RequestContext } from '#/core/context';

/** A browser as `parseDevice` reads it: fixed labels, null where the headers do not tell. */
export interface RequestDevice {
  name: string | null;
  type: 'mobile' | 'desktop';
  os: string | null;
  /** The version a person knows: Android and macOS by number, Windows as 10 or 11. Only Chromium browsers tell it. */
  osVersion: string | null;
  browser: string | null;
}

/**
 * Raw client hint headers of Chromium. It sends Sec-CH-UA, -Mobile and -Platform on every HTTPS request, and -Model and
 * -Platform-Version once the page asks for them (`Accept-CH` in index.html).
 */
export interface ClientHints {
  brands?: string;
  mobile?: string;
  platform?: string;
  model?: string;
  platformVersion?: string;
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

// Specific patterns precede generic ones: iPhone UAs contain "like Mac OS X" and Android UAs contain "Linux".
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

/** A hint's structured-field string without its quotes. */
const unquote = (value: string | undefined) => value?.trim().replace(/^"|"$/g, '');

/** Reduced Chrome UAs send "K" in the model's slot, Firefox "Mobile" or "Tablet", and a computer's model hint is empty. */
const validModel = (model: string | undefined) => {
  const trimmed = model?.trim();
  if (!trimmed || trimmed.length > 40 || /^(?:K|wv|Mobile|Tablet|rv:.*)$/.test(trimmed)) return null;
  return trimmed;
};

const androidModel = (ua: string) => validModel(/\bAndroid [\d.]+; ([^;)]+?)(?: Build\/[^;)]*)?[;)]/.exec(ua)?.[1]);

/** Windows reports 13 and up for Windows 11, 1 to 10 for Windows 10, and 0 for older versions. */
const osVersionOf = (os: string | null, platformVersion: string | undefined) => {
  const match = /^(\d+)(?:\.(\d+))?/.exec(platformVersion ?? '');
  if (!match) return null;
  const major = Number(match[1]);
  if (os === 'Android') return String(major);
  if (os === 'macOS') return major >= 11 ? String(major) : `${major}.${match[2] ?? 0}`;
  if (os === 'Windows') return major >= 13 ? '11' : major >= 1 ? '10' : null;
  return null;
};

/** Device name, type, OS, its version and browser; every value but the length-capped model is a fixed label. */
export const parseDevice = (userAgent: string | undefined, hints: ClientHints = {}): RequestDevice => {
  const ua = (userAgent ?? '').slice(0, 500);
  const platform = unquote(hints.platform);

  const os = (platform && hintPlatforms.get(platform)) || firstMatch(ua, osPatterns);
  const browser = hintBrands.find(([brand]) => hints.brands?.includes(`"${brand}"`))?.[1] ?? firstMatch(ua, browserPatterns);
  const mobile = hints.mobile === '?1' || (hints.mobile !== '?0' && /\b(?:Mobi|iPhone|iPod)/.test(ua) && !/\b(?:iPad|Tablet)\b/.test(ua));
  const apple = /\b(iPhone|iPad|iPod|Macintosh)\b/.exec(ua)?.[1];

  const name = apple ? `Apple ${apple}` : (validModel(unquote(hints.model)) ?? androidModel(ua));
  return { name, type: mobile ? 'mobile' : 'desktop', os, osVersion: osVersionOf(os, unquote(hints.platformVersion)), browser };
};

/** The requesting device, from its User-Agent header and Chromium's client hints. */
export const requestDevice = (ctx: RequestContext) =>
  parseDevice(ctx.req.header('User-Agent'), {
    brands: ctx.req.header('Sec-CH-UA'),
    mobile: ctx.req.header('Sec-CH-UA-Mobile'),
    platform: ctx.req.header('Sec-CH-UA-Platform'),
    model: ctx.req.header('Sec-CH-UA-Model'),
    platformVersion: ctx.req.header('Sec-CH-UA-Platform-Version'),
  });

/** A device in the four columns the session and passkey tables share. */
export const deviceColumns = (device: RequestDevice) => ({
  deviceName: device.name,
  deviceType: device.type,
  deviceOs: device.os,
  browser: device.browser,
});
