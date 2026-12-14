// review:reviewed by:flipvanhaaren (2026-12-13, 35cceed0)

/**
 * Parts of this file are derived from [React](https://github.com/facebook/react).
 * @license MIT
 */

const matchHtmlRegExp = /["'&<>]/;

const ascii = {
  DOUBLE_QUOTE: 34,
  AMPERSAND: 38,
  SINGLE_QUOTE: 39,
  LESS_THAN: 60,
  GREATER_THAN: 62,
} as const;

/**
 * Slightly modified version of React's
 * [`escapeHtml`](https://github.com/facebook/react/blob/dddfe688206dafa5646550d351eb9a8e9c53654a/packages/react-dom-bindings/src/server/escapeTextForBrowser.js#L53).
 */
export function escapeString(string: string) {
  const str = String(string);
  const match = matchHtmlRegExp.exec(str);

  if (!match) {
    return str;
  }

  let escape;
  let html = '';
  let index;
  let lastIndex = 0;

  for ({ index } = match; index < str.length; index++) {
    switch (str.charCodeAt(index)) {
      case ascii.DOUBLE_QUOTE:
        escape = '&quot;';
        break;
      case ascii.AMPERSAND:
        escape = '&amp;';
        break;
      case ascii.SINGLE_QUOTE:
        escape = '&#x27;';
        break;
      case ascii.LESS_THAN:
        escape = '&lt;';
        break;
      case ascii.GREATER_THAN:
        escape = '&gt;';
        break;
      default:
        // eslint-disable-next-line no-continue
        continue;
    }

    if (lastIndex !== index) {
      html += str.slice(lastIndex, index);
    }

    lastIndex = index + 1;
    html += escape;
  }

  return lastIndex !== index ? html + str.slice(lastIndex, index) : html;
}

/** Text content: `&` and `<` are the only characters that can start markup. */
export const escapeText = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;');

/** A double-quoted attribute value: `&` and `"` are the only characters that can end or alter it. */
export const escapeAttribute = (value: string) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
