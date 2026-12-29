// review:unreviewed

import { describe, expectTypeOf, it } from 'vitest';
import type { deepHierarchy } from './src/testing/deep-fixture.ts';
import type { wideHierarchy } from './src/testing/wide-fixture.ts';
import type { AncestorOf, HomeChannelOf, NullableAncestorOf, RequiredAncestorIdsOf } from './types.ts';

type DeepEntity = typeof deepHierarchy._channel | typeof deepHierarchy._product;
type DeepProduct = typeof deepHierarchy._product;
type WideEntity = typeof wideHierarchy._channel | typeof wideHierarchy._product;

// The template declares no channel below the organization: an app's deeper hierarchy runs these arms, checked here.
describe('hierarchy types with channels below the organization', () => {
  it('walks the ancestors of a channel and of products at two depths', () => {
    expectTypeOf<AncestorOf<DeepEntity, 'project'>>().toEqualTypeOf<'courseSection' | 'course' | 'organization'>();
    expectTypeOf<AncestorOf<DeepEntity, 'item'>>().toEqualTypeOf<'project' | 'courseSection' | 'course' | 'organization'>();
    expectTypeOf<AncestorOf<WideEntity, 'task'>>().toEqualTypeOf<'project' | 'organization'>();
    expectTypeOf<AncestorOf<DeepEntity, 'organization'>>().toBeNever();
    expectTypeOf<AncestorOf<DeepEntity, 'user'>>().toBeNever();
  });

  it('homes a product at the channels between it and the organization', () => {
    expectTypeOf<HomeChannelOf<DeepEntity, 'task'>>().toEqualTypeOf<'project' | 'courseSection' | 'course'>();
    expectTypeOf<HomeChannelOf<WideEntity, 'task'>>().toEqualTypeOf<'project'>();
  });

  it('lists the ancestors a variable-depth row may leave unset', () => {
    expectTypeOf<NullableAncestorOf<DeepProduct, 'item'>>().toEqualTypeOf<'project' | 'courseSection' | 'course'>();
    expectTypeOf<NullableAncestorOf<DeepProduct, 'task'>>().toBeNever();
    expectTypeOf<NullableAncestorOf<DeepProduct, 'project'>>().toBeNever();
  });

  it('requires the ancestor ids of one known type, and none of a union or a plain string', () => {
    interface TaskIds {
      readonly projectId: string | null;
      readonly organizationId: string | null;
    }
    expectTypeOf<RequiredAncestorIdsOf<WideEntity, 'task'>>().toEqualTypeOf<TaskIds>();
    expectTypeOf<{ projectId: string }>().not.toExtend<RequiredAncestorIdsOf<WideEntity, 'task'>>();
    expectTypeOf<RequiredAncestorIdsOf<WideEntity, 'task' | 'label'>>().toBeUnknown();
    expectTypeOf<RequiredAncestorIdsOf<WideEntity, string>>().toBeUnknown();
  });
});
