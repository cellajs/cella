// review:flipvanhaaren status:reviewed (2026-12-12, 50727c2d)

import { appConfig } from 'shared';

function toColorIndex(id: string) {
  for (let i = id.length - 1; i >= 0; i--) {
    const char = id[i].toLowerCase();
    if (char >= '0' && char <= '9') return Number(char);
    if (char >= 'a' && char <= 'z') return (char.charCodeAt(0) - 'a'.charCodeAt(0)) % 10;
  }
  return null;
}

export const placeholderColorClass = (id?: string) => {
  if (!id) return 'bg-gray-300';
  return appConfig.placeholderColors[toColorIndex(id) ?? 0];
};

export const placeholderCoverClass = (id?: string) => `${placeholderColorClass(id)} dark:bg-linear-to-b dark:from-black/40 dark:to-black/40`;
