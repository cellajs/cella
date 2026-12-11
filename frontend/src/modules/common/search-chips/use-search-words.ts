// review status:unreviewed

import { useEffect, useRef, useState } from 'react';
import { useDebounce } from '~/hooks/use-debounce';
import { typingPause } from '~/modules/common/search-field';

const wordSeparators = /[\s,]+/;
const splitOnSeparators = (text: string) => text.split(wordSeparators);
const joinQuery = (words: string[], draft: string) => [...words, draft.trim()].filter(Boolean).join(' ');

const isComposing = (event: Event) => event instanceof InputEvent && event.isComposing;

/** A finished word being edited in place, and its text so far. */
export interface WordEdit {
  word: string;
  text: string;
}

interface SearchWordsOptions {
  value: string;
  onSearch: (value: string, typingWord: string) => void;
  wordEdit?: WordEdit | null;
  /** The list's own split (`SearchSyntax.split`). */
  split?: (text: string) => string[];
}

/** Finished words become chips; the word being typed filters until a separator or a commit finishes it. */
export function useSearchWords({ value, onSearch, wordEdit, split = splitOnSeparators }: SearchWordsOptions) {
  const splitWords = (text: string) => split(text).filter(Boolean);
  const [words, setWords] = useState(() => splitWords(value));
  const [draft, setDraft] = useState('');
  // The chip word taken back into the draft; abandoning the draft restores its chip
  const [takenBack, setTakenBack] = useState<string | null>(null);

  const editedWords = wordEdit ? [...new Set(words.flatMap((other) => (other === wordEdit.word ? splitWords(wordEdit.text) : [other])))] : words;
  const query = joinQuery(editedWords, draft);
  const typedQuery = useDebounce(query, typingPause);
  const sentRef = useRef(value);
  const typingWord = draft.trim();

  const send = (next: string, typing = '') => {
    sentRef.current = next;
    onSearch(next, typing);
  };

  useEffect(() => {
    if (typedQuery !== sentRef.current) send(typedQuery, typingWord);
  }, [typedQuery]);

  // A `value` this hook did not send: a reset, a recent search or the back button
  useEffect(() => {
    if (value === sentRef.current) return;
    sentRef.current = value;
    setWords(splitWords(value));
    setDraft('');
    setTakenBack(null);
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
    const next = (wordEdit?.word === removed ? words : editedWords).filter((other) => other !== removed);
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

  const saveWordEdit = () => setWords(editedWords);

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
    saveWordEdit,
    clearWords,
  };
}
