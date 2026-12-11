// review status:unreviewed

import type { ProductEntityType } from 'shared';

/** Derives the columns an entity's update operation stores from its description; pure and synchronous. */
type DescriptionDerivation = (description: string) => Record<string, unknown>;

const derivations = new Map<ProductEntityType, DescriptionDerivation>();

/** Pass the derivation the update operation runs: the collaborative patch carries what the relay's write stores. */
export function registerDescriptionDerivation(entityType: ProductEntityType, derive: DescriptionDerivation): void {
  derivations.set(entityType, derive);
}

/** Catches a throwing derivation: a commit never fails on a derivation's error. */
export function deriveDescriptionFields(entityType: ProductEntityType, description: string): Record<string, unknown> {
  const derive = derivations.get(entityType);
  if (!derive) return {};
  try {
    return derive(description);
  } catch (error) {
    console.error('[description derivation]', entityType, error);
    return {};
  }
}
