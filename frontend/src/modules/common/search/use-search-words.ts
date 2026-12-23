// review:unreviewed

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useDebounce } from '~/hooks/use-debounce';
import { typingPause } from '~/modules/common/search/search-field';

const wordSeparators = /[\s,]+/;
const splitOnSeparators = (text: string) => text.split(wordSeparators);
const joinQuery = (words: string[], typedText: string) => [...words, typedText.trim()].filter(Boolean).join(' ');

const isComposing = (event: Event) => event instanceof InputEvent && event.isComposing;

interface SearchWordsOptions {
  value: string;
  onSearch: (value: string, typingWord: string) => void;
  /** The list's own split (`SearchSyntax.split`). */
  split?: (text: string) => string[];
}

export interface SearchWords {
  words: string[];
  typedText: string;
  typingWord: string;
  /** The words and the typed text, joined. */
  query: string;
  /** The typed words are not applied yet: a count shown now belongs to an earlier search. */
  isPending: boolean;
  /** Makes the word being typed a chip and applies at once; returns the resulting query. */
  commitTyped: () => string;
  /** Drops the typed text; a word taken back into the input becomes a chip again. */
  abandonTyped: () => void;
  typeInput: (next: string, event: Event) => void;
  removeWord: (removed: string) => void;
  /** Moves a chip's word into the input for retyping; the typed text it replaces becomes a chip. */
  takeBackWord: (word: string) => void;
  /** Backspace in an empty input: true when a word came back, whose last character the key deletes unless cancelled. */
  takeBackLastWord: () => boolean;
  /** Forgets every word; the caller's reset writes the empty search. */
  clearWords: () => void;
  /** Takes a search applied from outside in place of the field's words, also one equal to the search sent last. */
  takeQuery: (next: string) => void;
}

/** Finished words become chips; the word being typed filters until a separator or a commit finishes it. */
export function useSearchWords({ value, onSearch, split = splitOnSeparators }: SearchWordsOptions): SearchWords {
  const splitWords = (text: string) => split(text).filter(Boolean);
  const [words, setWords] = useState(() => splitWords(value));
  const [typedText, setTypedText] = useState('');
  // The chip word taken back into the typed text; abandoning the typed text restores its chip
  const [takenBack, setTakenBack] = useState<string | null>(null);

  const query = joinQuery(words, typedText);
  const typedQuery = useDebounce(query, typingPause);
  const sentRef = useRef(value);
  const typingWord = typedText.trim();

  const send = (next: string, typing = '') => {
    sentRef.current = next;
    onSearch(next, typing);
  };

  const sendTyped = useEffectEvent((typed: string) => send(typed, typingWord));
  useEffect(() => {
    if (typedQuery !== sentRef.current) sendTyped(typedQuery);
  }, [typedQuery]);

  const takeQuery = (next: string) => {
    sentRef.current = next;
    setWords(splitWords(next));
    setTypedText('');
    setTakenBack(null);
  };

  // A `value` this hook did not send: a reset or the back button
  const takeValue = useEffectEvent(takeQuery);
  useEffect(() => {
    if (value !== sentRef.current) takeValue(value);
  }, [value]);

  const withWord = (list: string[], word: string | null) => (word && !list.includes(word) ? [...list, word] : list);

  const commitTyped = () => {
    const nextWords = withWord(words, typingWord);
    setWords(nextWords);
    setTypedText('');
    setTakenBack(null);
    const next = joinQuery(nextWords, '');
    if (next !== sentRef.current) send(next);
    return next;
  };

  const abandonTyped = () => {
    if (!typedText) return;
    const nextWords = withWord(words, takenBack);
    setWords(nextWords);
    setTypedText('');
    setTakenBack(null);
    send(joinQuery(nextWords, ''));
  };

  const typeInput = (next: string, event: Event) => {
    const parts = isComposing(event) ? [next] : split(next);
    const finished = parts.slice(0, -1).filter((part) => part && !words.includes(part));
    const nextTyped = parts.at(-1) ?? '';
    if (finished.length) setWords([...words, ...finished]);
    if (!nextTyped) setTakenBack(null);
    setTypedText(nextTyped);
  };

  const removeWord = (removed: string) => {
    const next = words.filter((other) => other !== removed);
    setWords(next);
    send(joinQuery(next, typedText));
  };

  const takeBackWord = (word: string) => {
    setWords(
      withWord(
        words.filter((other) => other !== word),
        typingWord,
      ),
    );
    setTypedText(word);
    setTakenBack(word);
  };

  const takeBackLastWord = () => {
    const lastWord = words.at(-1);
    if (lastWord) takeBackWord(lastWord);
    return !!lastWord;
  };

  const clearWords = () => {
    setWords([]);
    setTypedText('');
    setTakenBack(null);
    sentRef.current = '';
  };

  return {
    words,
    typedText,
    typingWord,
    query,
    isPending: query !== value,
    commitTyped,
    abandonTyped,
    typeInput,
    removeWord,
    takeBackWord,
    takeBackLastWord,
    clearWords,
    takeQuery,
  };
}
