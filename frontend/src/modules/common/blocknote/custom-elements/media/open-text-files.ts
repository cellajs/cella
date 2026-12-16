// review:unreviewed

import { create } from 'zustand';
import { loadFileText, maxTextFileBytes } from '~/modules/attachment/helpers/read-text';
import type { RefContext } from '~/modules/attachment/helpers/resolve-url';
import type { MediaBlockShape } from '~/modules/common/blocknote/custom-elements/media/media-props';

/** A text file a reader opened in its row's box. */
export type OpenTextFile = { status: 'loading' } | { status: 'failed' } | { status: 'open'; text: string };

/** Outlives the row: the editor and the read-only render take turns, and a board unmounts a card that scrolls away. */
const useOpenTextFileStore = create<{ files: Readonly<Record<string, OpenTextFile>> }>(() => ({ files: {} }));

/** How far each open file is scrolled, for the row that next shows it. */
const scrollTops = new Map<string, number>();

/** Documents share block ids, and an undo or a replaced file keeps the id: the document and the file are part of the key. */
export const openTextFileKey = (documentKey: string | undefined, { id, props }: Pick<MediaBlockShape, 'id' | 'props'>) =>
  [documentKey ?? '', id, props.url].join(':');

export const useOpenTextFile = (key: string): OpenTextFile | undefined => useOpenTextFileStore((state) => state.files[key]);

const setFile = (key: string, file: OpenTextFile) => useOpenTextFileStore.setState(({ files }) => ({ files: { ...files, [key]: file } }));

export const openTextFile = async (key: string, props: MediaBlockShape['props'], context: RefContext) => {
  const loading: OpenTextFile = { status: 'loading' };
  setFile(key, loading);
  const text = await loadFileText(props, context, maxTextFileBytes);
  // Closed meanwhile, or closed and opened again
  if (useOpenTextFileStore.getState().files[key] !== loading) return;
  setFile(key, typeof text === 'string' ? { status: 'open', text } : { status: 'failed' });
};

export const closeTextFile = (key: string) => {
  scrollTops.delete(key);
  useOpenTextFileStore.setState(({ files }) => ({ files: Object.fromEntries(Object.entries(files).filter(([openKey]) => openKey !== key)) }));
};

const keptEvents = ['mousedown', 'click', 'keydown', 'copy'];

/** A ref for an open file's scroll area: it starts where the last one stood. */
export const holdTextFileScroll = (key: string) => (element: HTMLElement | null) => {
  if (!element) return;
  element.scrollTop = scrollTops.get(key) ?? 0;
  const save = () => scrollTops.set(key, element.scrollTop);
  // The editor around it would take a press, a key or a copy for its own document's, and a card would start editing
  const keep = (event: Event) => {
    if (!(event instanceof KeyboardEvent && (event.key === 'Escape' || event.key === 'Tab'))) event.stopPropagation();
  };
  element.addEventListener('scroll', save, { passive: true });
  for (const type of keptEvents) element.addEventListener(type, keep);
  return () => {
    element.removeEventListener('scroll', save);
    for (const type of keptEvents) element.removeEventListener(type, keep);
  };
};
