// review status:unreviewed

import type { LucideProps } from 'lucide-react';
import type { ComponentType } from 'react';

/** Omits Lucide's pixel `size`: global CSS sizes icons. */
export type IconComponent = ComponentType<Omit<LucideProps, 'size'>>;
