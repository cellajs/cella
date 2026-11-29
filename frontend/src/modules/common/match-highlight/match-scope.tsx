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

/** Provides the folded search terms (`parseTerms`) that `HighlightText` and `useMatchHighlight` paint below it; without one nothing is painted. */
export function MatchScope({ terms, fold = foldText, children }: MatchScopeProps) {
  return (
    <MatchScopeContext.Provider value={terms}>
      <MatchFoldContext.Provider value={fold}>{children}</MatchFoldContext.Provider>
    </MatchScopeContext.Provider>
  );
}

export const useMatchScope = () => useContext(MatchScopeContext);

/** The scope's fold, for a painter that finds its ranges outside render. */
export const useMatchFold = () => useContext(MatchFoldContext);

/** Where the scope's terms occur in `text`, folded as the scope's terms were. */
export function useMatchRanges(text: string) {
  return findMatchRanges(text, useMatchScope(), useMatchFold());
}

interface SearchScopeProps {
  /** A search query: its words are painted. */
  q?: string;
  children: ReactNode;
}

/** A `MatchScope` for a list's search query, around the list it filters. */
export function SearchScope({ q, children }: SearchScopeProps) {
  return <MatchScope terms={parseTerms(q)}>{children}</MatchScope>;
}
