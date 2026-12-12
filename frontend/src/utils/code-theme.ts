// review:flipvanhaaren status:reviewed (2026-12-12, 8ea8466f)

import type { ThemeRegistration } from '@shikijs/core';

const type = 'var(--code-type)';

/** Also read at build time by vite.config.ts; each color matches its part in the JSON viewer's theme. */
export const codeTheme = {
  name: 'code' as const,
  type: 'light',
  fg: 'var(--foreground-soft)',
  bg: 'transparent',
  settings: [
    { settings: { foreground: 'var(--foreground-soft)', background: 'transparent' } },
    { scope: ['keyword', 'storage'], settings: { foreground: 'var(--foreground)', fontStyle: 'bold' } },
    { scope: ['punctuation', 'keyword.operator', 'storage.type.function.arrow'], settings: { foreground: 'var(--muted-foreground)', fontStyle: '' } },
    { scope: ['comment', 'punctuation.definition.comment'], settings: { foreground: 'var(--muted-foreground)', fontStyle: 'italic' } },
    {
      scope: ['string', 'punctuation.definition.string', 'meta.definition.variable', 'markup.heading', 'markup.bold', 'markup.inline.raw'],
      settings: { foreground: 'var(--foreground)' },
    },
    { scope: ['constant.numeric'], settings: { foreground: 'var(--code-number)' } },
    { scope: ['constant.language'], settings: { foreground: 'var(--code-boolean)' } },
    { scope: ['constant.language.null', 'constant.language.undefined'], settings: { foreground: 'var(--muted-foreground)' } },
    {
      scope: [
        'meta.object-literal.key',
        'variable.object.property',
        'support.type.property-name',
        'punctuation.support.type.property-name',
        'entity.name.tag',
      ],
      settings: { foreground: 'var(--code-key)' },
    },
    { scope: ['entity.name.function', 'support.function', 'entity.name.command', 'entity.other.attribute-name'], settings: { foreground: type } },
    {
      scope: ['support.type.primitive', 'support.type.builtin', 'entity.name.type', 'entity.name.class'],
      settings: { foreground: type, fontStyle: 'italic' },
    },
  ],
} satisfies ThemeRegistration;
