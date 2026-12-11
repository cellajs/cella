// review status:unreviewed

// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const { foldText } = await import('shared/utils/text-match');
const { Combobox, ComboboxList } = await import('~/modules/ui/combobox');
const { SearchOptionsList, searchComboboxProps } = await import('~/modules/common/search-chips/search-options');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
});

const labels = {
  key: 'labels',
  label: 'Labels',
  options: [{ value: 'front-end', label: 'Front-end', count: 1, isSelected: false }],
  onToggle: () => {},
};

const withoutJoiners = (text: string) => foldText(text).replace(/[-’]/g, '');

const renderList = async (typingWord: string, groups: (typeof labels)[], fold?: (text: string) => string) => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root?.render(
      <Combobox {...searchComboboxProps} inline open>
        <ComboboxList>
          <SearchOptionsList typingWord={typingWord} groups={groups} recents={[]} hasChips={false} isResultPending={false} fold={fold} />
        </ComboboxList>
      </Combobox>,
    ),
  );
  return container;
};

const suggestions = async (typingWord: string, fold?: (text: string) => string) =>
  [...(await renderList(typingWord, [labels], fold)).querySelectorAll('[role="option"]')].map((option) => option.textContent);

describe('SearchOptionsList', () => {
  it('suggests a label written with a hyphen for the word typed without it, under a search that leaves hyphens out', async () => {
    expect(await suggestions('frontend', withoutJoiners)).toContain('Front-endLabels1');
    expect(await suggestions('front’end', withoutJoiners)).toContain('Front-endLabels1');
  });

  it('keeps hyphens for a list whose search keeps them', async () => {
    expect(await suggestions('frontend')).not.toContain('Front-endLabels1');
    expect(await suggestions('front-end')).toContain('Front-endLabels1');
  });

  it('draws no heading for a filter without values', async () => {
    const list = await renderList('', [labels, { ...labels, key: 'services', label: 'Services', options: [] }]);
    expect(list.textContent).toContain('Labels');
    expect(list.textContent).not.toContain('Services');
  });
});
