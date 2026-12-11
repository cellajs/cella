// review status:unreviewed

import { codeBlockConfig } from 'shared/documents/blocknote-schema-configs';
import { codeLanguages } from 'shared/file-kind';

type CodeLanguage = keyof typeof codeBlockConfig.supportedLanguages;

const languages = Object.keys(codeBlockConfig.supportedLanguages).filter((key): key is CodeLanguage => key in codeBlockConfig.supportedLanguages);

const findLanguage = (id: string) => languages.find((key) => key === id || codeBlockConfig.supportedLanguages[key].aliases.includes(id));

/** The `supportedLanguages` key for an id, VS Code mode or extension, matched like BlockNote matches a typed fence. */
export const supportedLanguage = (language: string): CodeLanguage => findLanguage(language.trim().toLowerCase()) ?? codeBlockConfig.defaultLanguage;

/** The supported key an id names, else the id cleaned: shown as plain text, it is kept for a later grammar. */
export const codeBlockLanguage = (language: string) => {
  const id = language
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_+#.-]/g, '')
    .slice(0, 32);
  return findLanguage(id) ?? (id || codeBlockConfig.defaultLanguage);
};

const extensionSafe = (id: string) => id.replace(/[^a-z0-9]/g, '').slice(0, 16);

export const languageExtension = (language: string) => {
  const id = codeBlockLanguage(language);
  return Object.hasOwn(codeLanguages, id) ? codeLanguages[id].extensions[0] : extensionSafe(id) || 'txt';
};

export const extensionLanguage = (extension: string) => {
  const ext = extension.toLowerCase();
  return findLanguage(ext) ?? Object.entries(codeLanguages).find(([, { extensions }]) => extensions.includes(ext))?.[0] ?? ext;
};

export const languageName = (language: string) => {
  const id = findLanguage(language) ?? language;
  return Object.hasOwn(codeLanguages, id) ? codeLanguages[id].name : undefined;
};
