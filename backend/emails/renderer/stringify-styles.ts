// review:flipvanhaaren status:reviewed (2026-12-13, 368599ef)

/**
 * Parts of this file are derived from [Hyperons](https://github.com/i-like-robots/hyperons).
 * @license MIT
 */
import type { CSSProperties } from 'react';

const UPPERCASE = /([A-Z])/g;

const MS = /^ms-/;

const UNITLESS_PROPS = new Set([
  'animationIterationCount',
  'columns',
  'columnCount',
  'flex',
  'flexGrow',
  'flexShrink',
  'fontWeight',
  'gridColumn',
  'gridColumnEnd',
  'gridColumnStart',
  'gridRow',
  'gridRowEnd',
  'gridRowStart',
  'lineHeight',
  'opacity',
  'order',
  'orphans',
  'tabSize',
  'widows',
  'zIndex',
  'zoom',
]);

const CACHE: Record<string, string> = {};

function hyphenateChar(char: string) {
  return `-${char.toLowerCase()}`;
}

function hyphenateString(prop: string) {
  return prop.replace(UPPERCASE, hyphenateChar).replace(MS, '-ms-');
}

/**
 * The caller escapes the result as an attribute value.
 * Based on Hyperon's [`stringifyStyles`](https://github.com/i-like-robots/hyperons/blob/main/src/stringify-styles.js).
 */
export function stringifyStyles(styles: CSSProperties) {
  const parts = [];
  for (const key of Object.keys(styles) as ReadonlyArray<keyof typeof styles>) {
    const value = styles[key];
    if (value != null) {
      const unit = typeof value === 'number' && value !== 0 && !UNITLESS_PROPS.has(key) ? 'px' : '';
      const normalized = CACHE[key] || (CACHE[key] = hyphenateString(key));
      parts.push(`${normalized}:${value}${unit}`);
    }
  }

  return parts.join(';');
}
