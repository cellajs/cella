// review:unreviewed

import { toggleButtonSelector } from '~/modules/common/blocknote/helpers/toggle-state';

export const blockProps = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' };
export const text = (value: string) => [{ type: 'text', text: value, styles: {} }];

interface FixtureBlock {
  id: string;
  type: string;
  props: Record<string, unknown>;
  content: unknown;
  children: FixtureBlock[];
}

const paragraph = (id: string, value: string): FixtureBlock => ({ id, type: 'paragraph', props: blockProps, content: text(value), children: [] });

export type ToggleName = 'rollout' | 'fallback' | 'questions';

const toggleNames: ToggleName[] = ['rollout', 'fallback', 'questions'];

/** Block ids carry `scope`: story files run side by side and share one localStorage. */
export const toggleFixture = (scope: string) => {
  const id = (name: string) => `${scope}-${name}`;
  const key = (name: ToggleName) => `toggle-${id(name)}`;

  const document = JSON.stringify([
    paragraph(id('intro'), 'Read the plan below.'),
    {
      id: id('rollout'),
      type: 'toggleListItem',
      props: blockProps,
      content: text('Rollout'),
      children: [
        paragraph(id('rollout-text'), 'Start with the beta group on Monday.'),
        {
          id: id('fallback'),
          type: 'toggleListItem',
          props: blockProps,
          content: text('Fallback'),
          children: [paragraph(id('fallback-text'), 'Roll back with the pineapple switch.')],
        },
      ],
    },
    {
      id: id('questions'),
      type: 'heading',
      props: { ...blockProps, level: 3, isToggleable: true },
      content: text('Questions'),
      children: [paragraph(id('questions-text'), 'Ask in the channel.')],
    },
  ] satisfies FixtureBlock[]);

  /** Forgets the toggles' stored state; returns itself for use as a cleanup. */
  const forget = (): (() => void) => {
    for (const name of toggleNames) localStorage.removeItem(key(name));
    return forget;
  };

  return {
    document,
    forget,
    /** BlockNote's stored state of a toggle: 'true', 'false' or null when never toggled. */
    stored: (name: ToggleName) => localStorage.getItem(key(name)),
    store: (name: ToggleName, open: boolean) => localStorage.setItem(key(name), String(open)),
    arrow: (container: ParentNode, name: ToggleName) =>
      container.querySelector<HTMLButtonElement>(`[data-id="${id(name)}"] > ${toggleButtonSelector}`),
  };
};
