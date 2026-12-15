// review:unreviewed

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useDebounce } from '~/hooks/use-debounce';
import { typingPause } from '~/modules/common/search/search-field';

const wordSeparators = /[\s,]+/;
const splitOnSeparators = (text: string) => text.split(wordSeparators);
const joinQuery = (words: string[], draft: string) => [...words, draft.trim()].filter(Boolean).join(' ');

const isComposing = (event: Event) => event instanceof InputEvent && event.isComposing;

interface SearchWordsOptions {
  value: string;
  onSearch: (value: string, typingWord: string) => void;
  /** The list's own split (`SearchSyntax.split`). */
  split?: (text: string) => string[];
}

/** Finished words become chips; the word being typed filters until a separator or a commit finishes it. */
export function useSearchWords({ value, onSearch, split = splitOnSeparators }: SearchWordsOptions) {
  const splitWords = (text: string) => split(text).filter(Boolean);
  const [words, setWords] = useState(() => splitWords(value));
  const [draft, setDraft] = useState('');
  // The chip word taken back into the draft; abandoning the draft restores its chip
  const [takenBack, setTakenBack] = useState<string | null>(null);

  const query = joinQuery(words, draft);
  const typedQuery = useDebounce(query, typingPause);
  const sentRef = useRef(value);
  const typingWord = draft.trim();

  const send = (next: string, typing = '') => {
    sentRef.current = next;
    onSearch(next, typing);
  };

  const sendTyped = useEffectEvent((typed: string) => send(typed, typingWord));
  useEffect(() => {
    if (typedQuery !== sentRef.current) sendTyped(typedQuery);
  }, [typedQuery]);

  // A `value` this hook did not send: a reset, a recent search or the back button
  const takeValue = useEffectEvent((next: string) => {
    sentRef.current = next;
    setWords(splitWords(next));
    setDraft('');
    setTakenBack(null);
  });
  useEffect(() => {
    if (value !== sentRef.current) takeValue(value);
  }, [value]);

  const withWord = (list: string[], word: string | null) => (word && !list.includes(word) ? [...list, word] : list);

  /** Makes the word being typed a chip and applies at once; returns the resulting query. */
  const commitDraft = () => {
    const nextWords = withWord(words, typingWord);
    setWords(nextWords);
    setDraft('');
    setTakenBack(null);
    const next = joinQuery(nextWords, '');
    if (next !== sentRef.current) send(next);
    return next;
  };

  /** Drops the draft; a word taken back into the input becomes a chip again. */
  const abandonDraft = () => {
    if (!draft) return;
    const nextWords = withWord(words, takenBack);
    setWords(nextWords);
    setDraft('');
    setTakenBack(null);
    send(joinQuery(nextWords, ''));
  };

  const typeInput = (next: string, event: Event) => {
    const parts = isComposing(event) ? [next] : split(next);
    const finished = parts.slice(0, -1).filter((part) => part && !words.includes(part));
    const nextDraft = parts.at(-1) ?? '';
    if (finished.length) setWords([...words, ...finished]);
    if (!nextDraft) setTakenBack(null);
    setDraft(nextDraft);
  };

  const removeWord = (removed: string) => {
    const next = words.filter((other) => other !== removed);
    setWords(next);
    send(joinQuery(next, draft));
  };

  /** Moves a chip's word into the input for retyping; the draft it replaces becomes a chip. */
  const takeBackWord = (word: string) => {
    setWords(
      withWord(
        words.filter((other) => other !== word),
        typingWord,
      ),
    );
    setDraft(word);
    setTakenBack(word);
  };

  /** Backspace in an empty input: true when a word came back, whose last character the key deletes unless cancelled. */
  const takeBackLastWord = () => {
    const lastWord = words.at(-1);
    if (lastWord) takeBackWord(lastWord);
    return !!lastWord;
  };

  /** Forgets every word; the caller's reset writes the empty search. */
  const clearWords = () => {
    setWords([]);
    setDraft('');
    setTakenBack(null);
    sentRef.current = '';
  };

  return {
    words,
    draft,
    typingWord,
    query,
    /** The typed words are not applied yet: a count shown now belongs to an earlier search. */
    isPending: query !== value,
    commitDraft,
    abandonDraft,
    typeInput,
    removeWord,
    takeBackWord,
    takeBackLastWord,
    clearWords,
  };
}
