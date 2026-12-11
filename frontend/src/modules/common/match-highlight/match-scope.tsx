// review status:unreviewed

import { createContext, type ReactNode, useContext } from 'react';
import { findMatchRanges, foldText, parseTerms, type TextFold } from 'shared/utils/text-match';

const MatchScopeContext = createContext<string[]>([]);
const MatchFoldContext = createContext<TextFold>(foldText);

interface MatchScopeProps {
  terms: string[];
  /** The fold the terms were folded with, for a list whose store folds otherwise. */
  fold?: TextFold;
  children: ReactNode;
}

/** Takes terms folded by `parseTerms`; without a scope, `HighlightText` and `useMatchHighlight` paint nothing. */
export function MatchScope({ terms, fold = foldText, children }: MatchScopeProps) {
  return (
    <MatchScopeContext.Provider value={terms}>
      <MatchFoldContext.Provider value={fold}>{children}</MatchFoldContext.Provider>
    </MatchScopeContext.Provider>
  );
}

export const useMatchScope = () => useContext(MatchScopeContext);

export const useMatchFold = () => useContext(MatchFoldContext);

export function useMatchRanges(text: string) {
  return findMatchRanges(text, useMatchScope(), useMatchFold());
}

interface SearchScopeProps {
  /** A search query: its words are painted. */
  q?: string;
  children: ReactNode;
}

export function SearchScope({ q, children }: SearchScopeProps) {
  return <MatchScope terms={parseTerms(q)}>{children}</MatchScope>;
}
