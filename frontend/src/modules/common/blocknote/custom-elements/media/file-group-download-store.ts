// review status:unreviewed

import { create } from 'zustand';

export interface GroupDownloadRun {
  controller: AbortController;
  /** Whole percent of the group's size fetched; null when the group's size is unknown. */
  percent: number | null;
}

/** A run outlives the footer that started it: the editor and the read-only render take turns. */
export const useGroupDownloadStore = create<{ runs: Readonly<Record<string, GroupDownloadRun>> }>(() => ({ runs: {} }));

const withoutRun = (runs: Readonly<Record<string, GroupDownloadRun>>, key: string) =>
  Object.fromEntries(Object.entries(runs).filter(([runKey]) => runKey !== key));

export const startGroupDownload = (key: string, run: GroupDownloadRun) =>
  useGroupDownloadStore.setState(({ runs }) => ({ runs: { ...runs, [key]: run } }));

/** A run that ended or was replaced records nothing. */
export const setGroupDownloadPercent = (key: string, controller: AbortController, percent: number | null) =>
  useGroupDownloadStore.setState((state) => {
    const run = state.runs[key];
    if (run?.controller !== controller || run.percent === percent) return state;
    return { runs: { ...state.runs, [key]: { controller, percent } } };
  });

/** A newer run under the same key stays. */
export const endGroupDownload = (key: string, controller: AbortController) =>
  useGroupDownloadStore.setState((state) => (state.runs[key]?.controller === controller ? { runs: withoutRun(state.runs, key) } : state));
