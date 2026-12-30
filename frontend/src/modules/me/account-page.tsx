// review:unreviewed

import { getTools, resolvePlacementList } from '~/lib/placements';
import { PageAside } from '~/modules/common/page/aside';
import { AsideLayout } from '~/modules/common/page/aside-layout';
import { SimpleHeader } from '~/modules/common/simple-header';
import { StickyBox } from '~/modules/common/sticky-box';
import { ToolCards } from '~/modules/common/tool-cards';
import { useCurrentUser } from '~/modules/user/user-store';

const slot = 'account.settings';

export function AccountPage() {
  const user = useCurrentUser();

  const sections = resolvePlacementList(slot, getTools(slot));

  return (
    <AsideLayout
      className="container my-4 md:mt-8"
      aside={
        <StickyBox offsetTop={12} className="group/sticky z-10 mt-2 max-h-[calc(100dvh-1.5rem)] overflow-y-auto px-1">
          <SimpleHeader className="p-3" title="c:account_settings" text="c:account_settings.text" collapseText />
          <PageAside tabs={sections} className="py-2" autoFocus />
        </StickyBox>
      }
    >
      <ToolCards slot={slot} tools={sections} context={user} />
    </AsideLayout>
  );
}
