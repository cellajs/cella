// review:unreviewed

import { useEffect } from 'react';
import { z } from 'zod';
import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';
import { isDebugMode } from '~/env';
import { type LocalUserStore, localUserPersist } from '~/query/idb-kv-storage';

const maxShapes = 200;

const storedSchema = z.object({ shapes: z.record(z.string(), z.unknown()) }).catch({ shapes: {} });

interface LastShapeState {
  /** By the caller's shape key, oldest first; loose data that the reader narrows with its own schema. */
  shapes: Record<string, unknown>;
  note: (shapeKey: string, shape: unknown) => void;
  reset: () => void;
}

/** What each view last showed of a shape known only from a response, such as its columns or count of cells. */
const useLastShapeStore = create<LastShapeState>()(
  devtools(
    persist(
      (set, get) => ({
        shapes: {},
        note: (shapeKey, shape) => {
          const { [shapeKey]: kept, ...others } = get().shapes;
          if (JSON.stringify(shape) === JSON.stringify(kept)) return;
          set({ shapes: Object.fromEntries([...Object.entries(others), [shapeKey, shape]].slice(-maxShapes)) });
        },
        reset: () => set({ shapes: {} }),
      }),
      {
        version: 1,
        partialize: (state) => ({ shapes: state.shapes }),
        ...localUserPersist('last-shape', (): LocalUserStore => useLastShapeStore),
        merge: (persisted, current) => ({ ...current, ...storedSchema.parse(persisted) }),
      },
    ),
    { enabled: isDebugMode, name: 'last shape store' },
  ),
);

/** @public The first frame of a repeat visit draws the last visit's shape: returns the stored value until `shown` is known. */
export function useLastShape<TShape>(shapeKey: string, schema: z.ZodType<TShape>, shown: TShape | undefined): TShape | undefined {
  const kept = useLastShapeStore(({ shapes }) => shapes[shapeKey]);
  useEffect(() => {
    if (shown !== undefined) useLastShapeStore.getState().note(shapeKey, shown);
  }, [shapeKey, shown]);
  return shown === undefined ? schema.safeParse(kept).data : shown;
}
