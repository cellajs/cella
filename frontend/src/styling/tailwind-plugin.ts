// review:flipvanhaaren status:reviewed (2026-12-12, cdfd3bde)

import typographyPlugin from '@tailwindcss/typography';
import { appConfig } from 'shared';
import plugin from 'tailwindcss/plugin';

type PluginApi = Parameters<Parameters<typeof plugin>[0]>[0];

// `[class~="not-prose"]` makes any ancestor class change restyle all prose. `.not-prose` matches the same elements.
const rewriteNotProse = (value: unknown): unknown => {
  if (typeof value === 'string') return value.replaceAll('[class~="not-prose"]', '.not-prose');
  if (Array.isArray(value)) return value.map(rewriteNotProse);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [rewriteNotProse(k), rewriteNotProse(v)]));
  return value;
};

// Cast: the package type `{ handler: () => void }` omits the handler's API argument and the plugin's `config`.
const typography = typographyPlugin() as unknown as { handler: (api: PluginApi) => void; config: { theme: Record<string, unknown> } };

/** Loaded by `@plugin` in tailwind.css for what CSS can't express; tailwind.css reads the `sm` breakpoint from here. */
export default plugin(
  (api) => {
    typography.handler({
      ...api,
      addVariant: (name, variant) => api.addVariant(name, rewriteNotProse(variant) as never),
      addComponents: (components, options) => api.addComponents(rewriteNotProse(components) as never, options),
    });
  },
  {
    theme: {
      ...typography.config.theme,
      screens: appConfig.theme.screenSizes,
    },
  },
);
