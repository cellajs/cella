// review status:unreviewed

import { SyntaxHighlightingExtension } from '@blocknote/core/extensions';
import { createBundledHighlighter, type DynamicImportLanguageRegistration, getTokenStyleObject } from '@shikijs/core';
import { createJavaScriptRawEngine } from '@shikijs/engine-javascript/raw';
import type { codeBlockConfig } from 'shared/documents/blocknote-schema-configs';
import { codeTheme } from '~/utils/code-theme';

/** Every language `codeBlockConfig` allows but plain text: BlockNote never asks a grammar for plain text. */
export type HighlightedLanguage = Exclude<keyof typeof codeBlockConfig.supportedLanguages, 'text'>;

/** Each grammar loads when a block first shows its language. */
const languages: Record<HighlightedLanguage, DynamicImportLanguageRegistration> = {
  html: () => import('@shikijs/langs-precompiled/html'),
  javascript: () => import('@shikijs/langs-precompiled/javascript'),
  json: () => import('@shikijs/langs-precompiled/json'),
  jsonc: () => import('@shikijs/langs-precompiled/jsonc'),
  markdown: () => import('@shikijs/langs-precompiled/markdown'),
  typescript: () => import('@shikijs/langs-precompiled/typescript'),
};
const createHighlighter = createBundledHighlighter({
  langs: languages,
  themes: { [codeTheme.name]: () => Promise.resolve(codeTheme) },
  engine: () => createJavaScriptRawEngine(),
});

let highlighter: ReturnType<typeof createHighlighter> | undefined;

// One highlighter per page: BlockNote keeps the first highlighter an editor makes for all editors
const codeHighlighter = () => {
  highlighter ??= createHighlighter({ themes: [codeTheme.name], langs: [] }).then((shiki) => {
    // prosemirror-highlight styles a token by its color alone unless it carries an `htmlStyle`: the theme's bold and italic need one
    const { codeToTokens } = shiki;
    shiki.codeToTokens = (code, options) => {
      const result = codeToTokens(code, options);
      for (const line of result.tokens) for (const token of line) token.htmlStyle ??= getTokenStyleObject(token);
      return result;
    };
    return shiki;
  });
  return highlighter;
};

/** Highlights code blocks with the theme of the docs and the code viewer. */
export const syntaxHighlighter = SyntaxHighlightingExtension({ createHighlighter: codeHighlighter });

/** Code as lines of tokens colored as the editor's code blocks color them. */
export const highlightCode = async (code: string, language: HighlightedLanguage) => {
  const shiki = await codeHighlighter();
  if (!shiki.getLoadedLanguages().includes(language)) await shiki.loadLanguage(language);
  return shiki.codeToTokens(code, { lang: language, theme: codeTheme.name }).tokens;
};
