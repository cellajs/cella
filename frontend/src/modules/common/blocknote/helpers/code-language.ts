import { codeBlockConfig } from 'shared/utils/blocknote-schema-configs';
import { codeLanguages } from 'shared/utils/file-kind';

type CodeLanguage = keyof typeof codeBlockConfig.supportedLanguages;

const languages = Object.keys(codeBlockConfig.supportedLanguages).filter((key): key is CodeLanguage => key in codeBlockConfig.supportedLanguages);

const findLanguage = (id: string) => languages.find((key) => key === id || codeBlockConfig.supportedLanguages[key].aliases.includes(id));

/** The `supportedLanguages` key a language id, VS Code mode or file extension names by key or alias, matched as BlockNote matches a typed fence. */
export const supportedLanguage = (language: string): CodeLanguage => findLanguage(language.trim().toLowerCase()) ?? codeBlockConfig.defaultLanguage;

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
  return Object.hasOwn(codeLanguages, id) ? codeLanguages[id].extensions[0] : extensionSafe(id) || 'txt';
};

/** The language a code file's extension names: the reverse of `languageExtension`. */
export const extensionLanguage = (extension: string) => {
  const ext = extension.toLowerCase();
  return findLanguage(ext) ?? Object.entries(codeLanguages).find(([, { extensions }]) => extensions.includes(ext))?.[0] ?? ext;
};

/** The name `codeLanguages` gives a language, named by its id or a supported alias; undefined for an id it does not know. */
export const languageName = (language: string) => {
  const id = findLanguage(language) ?? language;
  return Object.hasOwn(codeLanguages, id) ? codeLanguages[id].name : undefined;
};
