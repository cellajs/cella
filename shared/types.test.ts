// review:unreviewed

import { describe, expectTypeOf, it } from 'vitest';
import type { deepHierarchy } from './src/testing/deep-fixture.ts';
import type { wideHierarchy } from './src/testing/wide-fixture.ts';
import type { AncestorOf, HomeChannelOf, NullableAncestorOf } from './types.ts';

type DeepParents = typeof deepHierarchy._parentMap;
type DeepNullables = typeof deepHierarchy._nullableMap;
type WideParents = typeof wideHierarchy._parentMap;

// The template declares no channel below the organization: an app's deeper hierarchy runs these arms, checked here.
describe('hierarchy types with channels below the organization', () => {
  it('walks the ancestors of a channel and of products at two depths', () => {
    expectTypeOf<AncestorOf<DeepParents, 'project'>>().toEqualTypeOf<'courseSection' | 'course' | 'organization'>();
    expectTypeOf<AncestorOf<DeepParents, 'item'>>().toEqualTypeOf<'project' | 'courseSection' | 'course' | 'organization'>();
    expectTypeOf<AncestorOf<WideParents, 'task'>>().toEqualTypeOf<'project' | 'organization'>();
    expectTypeOf<AncestorOf<DeepParents, 'organization'>>().toBeNever();
    expectTypeOf<AncestorOf<DeepParents, 'user'>>().toBeNever();
  });

  it('homes a product at the channels between it and the organization', () => {
    expectTypeOf<HomeChannelOf<DeepParents, 'task'>>().toEqualTypeOf<'project' | 'courseSection' | 'course'>();
    expectTypeOf<HomeChannelOf<WideParents, 'task'>>().toEqualTypeOf<'project'>();
  });

  it('lists the ancestors a variable-depth row may leave unset', () => {
    expectTypeOf<NullableAncestorOf<DeepNullables, 'item'>>().toEqualTypeOf<'project' | 'courseSection' | 'course'>();
    expectTypeOf<NullableAncestorOf<DeepNullables, 'task'>>().toBeNever();
    expectTypeOf<NullableAncestorOf<DeepNullables, 'project'>>().toBeNever();
  });
});
