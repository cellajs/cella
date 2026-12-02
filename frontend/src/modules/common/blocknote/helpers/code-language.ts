import { codeBlockConfig } from 'shared/utils/blocknote-schema-configs';
import { codeLanguages } from 'shared/utils/file-kind';

export type CodeLanguage = keyof typeof codeBlockConfig.supportedLanguages;

const languages = Object.keys(codeBlockConfig.supportedLanguages).filter((key): key is CodeLanguage => key in codeBlockConfig.supportedLanguages);

const findLanguage = (id: string) => languages.find((key) => key === id || codeBlockConfig.supportedLanguages[key].aliases.includes(id));

/** The `supportedLanguages` key a language id, VS Code mode or file extension names by key or alias, matched as BlockNote matches a typed fence. */
export const supportedLanguage = (language: string): CodeLanguage => findLanguage(language.trim().toLowerCase()) ?? codeBlockConfig.defaultLanguage;

const languageExtensions: Record<CodeLanguage, string> = {
  text: 'txt',
  html: 'html',
  javascript: 'js',
  json: 'json',
  jsonc: 'jsonc',
  markdown: 'md',
  typescript: 'ts',
};

/** The language a code block stores for an id: the supported key it names, else the id cleaned, shown as plain text and kept for a later grammar. */
export const codeBlockLanguage = (language: string) => {
  const id = language
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_+#.-]/g, '')
    .slice(0, 32);
  return findLanguage(id) ?? (id || codeBlockConfig.defaultLanguage);
};

const extensionSafe = (id: string) => id.replace(/[^a-z0-9]/g, '').slice(0, 16);

/** The extension a file of code in a language takes: the language's own where known, else its id. */
export const languageExtension = (language: string) => {
  const id = codeBlockLanguage(language);
  const supported = findLanguage(id);
  if (supported) return languageExtensions[supported];
  return Object.hasOwn(codeLanguages, id) ? codeLanguages[id].extensions[0] : extensionSafe(id) || 'txt';
};

/** The language a code file's extension names: the reverse of `languageExtension`. */
export const extensionLanguage = (extension: string) => {
  const ext = extension.toLowerCase();
  const supported = findLanguage(ext);
  if (supported) return supported;
  return Object.entries(codeLanguages).find(([, { extensions }]) => extensions.includes(ext))?.[0] ?? ext;
};

/** The name of a language: its code block grammar's, else the one `codeLanguages` gives it; undefined for an id neither knows. */
export const languageName = (language: string) => {
  const supported = findLanguage(language);
  if (supported) return codeBlockConfig.supportedLanguages[supported].name;
  return Object.hasOwn(codeLanguages, language) ? codeLanguages[language].name : undefined;
};
