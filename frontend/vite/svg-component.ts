// review:unreviewed

import { readFile } from 'node:fs/promises';
import type { Plugin } from 'vite';

/** React's name for an SVG attribute: `class` is `className`, and a hyphen or colon joins in camelCase outside `data-` and `aria-`. */
const propName = (name: string) =>
  name === 'class' ? 'className' : /^(data|aria)-/.test(name) ? name : name.replace(/[-:]([a-z])/g, (_, letter: string) => letter.toUpperCase());

/** A `style` attribute as the object React takes. */
const styleObject = (style: string) =>
  Object.fromEntries(
    style.split(';').flatMap((rule) => {
      const [property, ...value] = rule.split(':');
      return property.trim() && value.length ? [[propName(property.trim()), value.join(':').trim()]] : [];
    }),
  );

/**
 * Imports `*.svg?react` as a React component: the root `<svg>` attributes become props that the caller's props override,
 * and the children render as markup. `replaceAttrValues` swaps whole attribute values, such as a color for a CSS variable.
 */
export const svgComponent = ({ replaceAttrValues = {} }: { replaceAttrValues?: Record<string, string> } = {}): Plugin => ({
  name: 'svg-component',
  enforce: 'pre',
  async load(id) {
    if (!id.endsWith('.svg?react')) return null;
    let svg = await readFile(id.slice(0, -'?react'.length), 'utf8');
    for (const [from, to] of Object.entries(replaceAttrValues)) svg = svg.replaceAll(`="${from}"`, `="${to}"`);
    const [, attributes, __html] = svg.match(/<svg\b([^>]*)>([\s\S]*)<\/svg>/) ?? this.error(`${id} holds no <svg> element`);
    const props = Object.fromEntries(
      [...attributes.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)]
        .filter(([, name]) => name !== 'version')
        .map(([, name, quoted, singleQuoted]) => {
          const value = quoted ?? singleQuoted;
          return [propName(name), name === 'style' ? styleObject(value) : value];
        }),
    );
    return `import { jsx } from 'react/jsx-runtime';
export default (props) => jsx('svg', { ...${JSON.stringify(props)}, ...props, dangerouslySetInnerHTML: { __html: ${JSON.stringify(__html)} } });`;
  },
});
