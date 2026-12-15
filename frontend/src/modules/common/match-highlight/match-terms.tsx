// review:unreviewed

import { createContext, type ReactNode, use } from 'react';
import { findMatchRanges, foldText, parseTerms, type TextFold } from 'shared/utils/text-match';

const MatchTermsContext = createContext<{ terms: string[]; fold: TextFold }>({ terms: [], fold: foldText });

interface MatchTermsProps {
  terms: string[];
  /** The fold the terms were folded with, for a list whose store folds otherwise. */
  fold?: TextFold;
  children: ReactNode;
}

/** Takes terms folded by `parseTerms`; outside a `MatchTerms`, `HighlightText` and `useMatchHighlight` paint nothing. */
export function MatchTerms({ terms, fold = foldText, children }: MatchTermsProps) {
  return <MatchTermsContext value={{ terms, fold }}>{children}</MatchTermsContext>;
}

export const useMatchTerms = () => use(MatchTermsContext).terms;

export const useMatchFold = () => use(MatchTermsContext).fold;

export function useMatchRanges(text: string) {
  return findMatchRanges(text, useMatchTerms(), useMatchFold());
}

interface SearchScopeProps {
  /** A search query: its words are painted. */
  q?: string;
  children: ReactNode;
}

export function SearchScope({ q, children }: SearchScopeProps) {
  return <MatchTerms terms={parseTerms(q)}>{children}</MatchTerms>;
}
