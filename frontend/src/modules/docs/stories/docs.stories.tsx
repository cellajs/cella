import type { Meta, StoryObj } from '@storybook/react-vite';
import { Suspense } from 'react';
import type { GenComponentSchema, GenOperationDetail, GenOperationSummary, GenResponseSummary } from 'sdk/docs-types';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { getSection, isProgrammaticScroll } from '~/hooks/scroll-spy-store';
import { useScrollSpy } from '~/hooks/use-scroll-spy';
import { sheeter } from '~/modules/common/sheeter/use-sheeter';
import { OperationExamples } from '~/modules/docs/operations/operation-examples';
import { OperationResponses } from '~/modules/docs/operations/operation-responses';
import { TagSchemasTable } from '~/modules/docs/schemas/tag-schemas-table';
import { CollapsibleTagItem } from '~/modules/docs/sidebar/collapsible-tag-item';
import { docsSidebarSheetId } from '~/modules/docs/sidebar/docs-sidebar-sheet';
import { OperationItem } from '~/modules/docs/sidebar/operations-sidebar';
import { PageBranch, type PageNode } from '~/modules/docs/sidebar/page-branch';
import { SchemaItem } from '~/modules/docs/sidebar/schemas-sidebar';
import { TagOperationsTable } from '~/modules/docs/tag-operations-table';
import { type DocPage, pageSectionId } from '~/modules/page/content';
import { SidebarMenu } from '~/modules/ui/sidebar';
import { getRouter } from '~/routes/-router-instance';
import { withApp } from '~/stories/with-app';

// ─── Fixtures shaped like the generated docs JSON ────────────────────────────

const operation = (id: string, summary: string, method: string, path: string, hash: string): GenOperationSummary => ({
  id,
  hash,
  method,
  path,
  tags: ['me'],
  summary,
  description: '',
  deprecated: false,
  hasParams: false,
  hasRequestBody: false,
  hasResponseBody: true,
  hasExample: true,
  extensions: {},
  extensionNames: [],
  tagsByKind: {},
});

const operations = [
  operation('getMe', 'Get me', 'get', '/me', 'tag/me/get/me'),
  operation('getMySessions', 'Get my sessions', 'get', '/me/sessions', 'tag/me/get/me-sessions'),
];

const schema = (name: string, tagsByKind: Record<string, string[]> = {}): GenComponentSchema => ({
  name,
  ref: `#/components/schemas/${name}`,
  type: 'object',
  schema: { type: 'object', properties: { id: { type: 'string' } } },
  schemaTag: 'data',
  tagsByKind,
});

const schemas = [
  schema('UserBase', { module: ['users'] }),
  schema('SessionBase', { module: ['me'] }),
  { ...schema('BadRequestError'), description: 'The request fails validation.', extendsRef: '#/components/schemas/ApiError' },
  schema('ApiError'),
];

const response = (status: number, description: string, extra: Partial<GenResponseSummary> = {}) => ({ status, description, ...extra });

const docsQueries = (details: GenOperationDetail[]): [readonly unknown[], unknown][] => [
  [['docs', 'schemas'], schemas],
  [['docs', 'zod-index'], new Map([['zGetMeResponse', 'export const zGetMeResponse = z.object({ id: z.string() });']])],
  [['docs', 'types-index'], new Map([['GetMeResponse', 'export type GetMeResponse = { id: string };']])],
  [['docs', 'tag-details', 'me'], details],
];

/** A tall page with a scroll-spy anchor far below the fold, so a queued scroll has somewhere to go. */
function WithAnchor({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <div>
      {children}
      <div className="h-[150vh]" />
      <div id={`spy-${id}`} className="h-10">
        anchor
      </div>
      <div className="h-screen" />
    </div>
  );
}

const meta = {
  title: 'docs/Docs',
  decorators: [withApp],
  // The harness has only a root route, so `to: '.'` links resolve to `/`
  parameters: { layout: 'fullscreen', app: { url: '/?q=keep' } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

// ─── Tag tables ──────────────────────────────────────────────────────────────

/** A path link scrolls to the operation and sets operationTag, keeping other search params. */
export const OperationsTagTable: Story = {
  render: () => (
    <WithAnchor id="tag/me/get/me-sessions">
      <TagOperationsTable operations={operations} tagName="me" />
    </WithAnchor>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const link = await canvas.findByTitle('/me/sessions');
    await expect(link).toHaveAttribute('href', '/?q=keep&operationTag=me#tag/me/get/me-sessions');
    await expect(canvas.queryAllByRole('columnheader')).toHaveLength(0);
    // An operation's row fades in from opacity 0 after its link is found.
    await waitFor(() => expect(canvas.getByText('getMySessions')).toBeVisible());

    await userEvent.click(link);

    await waitFor(() => expect(getSection()).toBe('tag/me/get/me-sessions'));
    const { location } = getRouter().state;
    await expect(location.pathname).toBe('/');
    await expect(location.hash).toBe('tag/me/get/me-sessions');
    await expect(location.search).toEqual({ q: 'keep', operationTag: 'me' });
  },
};

/** A schema name link scrolls to the schema and sets schemaTag; tag kinds render as columns with a header. */
export const SchemasTagTable: Story = {
  render: () => (
    <WithAnchor id="/components/schemas/SessionBase">
      <TagSchemasTable schemas={schemas} tagName="data" tagKinds={['module']} />
    </WithAnchor>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const link = await canvas.findByRole('link', { name: 'SessionBase' });
    await expect(link).toHaveAttribute('href', '/?q=keep&schemaTag=data#/components/schemas/SessionBase');
    await expect(canvas.getByRole('columnheader', { name: 'name' })).toBeVisible();
    await expect(canvas.getByRole('columnheader', { name: 'Module' })).toBeVisible();
    // A schema's row is still fading in from opacity 0 when its header shows.
    await waitFor(() => expect(canvas.getByText('users')).toBeVisible());

    await userEvent.click(link);

    await waitFor(() => expect(getSection()).toBe('/components/schemas/SessionBase'));
    const { location } = getRouter().state;
    await expect(location.pathname).toBe('/');
    await expect(location.hash).toBe('/components/schemas/SessionBase');
    await expect(location.search).toEqual({ q: 'keep', schemaTag: 'data' });
  },
};

// ─── Sidebar items ───────────────────────────────────────────────────────────

const sidebarOnClose = fn();

/** Sidebar rows link to their hash with the tag that renders it, mark the active row, and on click scroll there and close the sidebar sheet. */
export const SidebarItems: Story = {
  // A search that hides a row makes its link navigate; these rows stay in place
  parameters: { app: { url: '/' } },
  beforeEach: () => {
    sidebarOnClose.mockClear();
    sheeter.setState({ sheets: [] });
    return () => sheeter.setState({ sheets: [] });
  },
  render: () => (
    <WithAnchor id="tag/me/get/me">
      <div className="flex w-64 flex-col">
        <OperationItem operation={operations[0]} isActive={false} />
        <OperationItem operation={operations[1]} isActive />
        <SchemaItem schema={schemas[0]} isActive />
      </div>
    </WithAnchor>
  ),
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const openSidebarSheet = () =>
      sheeter.getState().create(null, { id: docsSidebarSheetId, side: 'left', triggerRef: { current: null }, onClose: sidebarOnClose });

    const getMe = await canvas.findByRole('link', { name: /^Get me\s*get$/ });
    const sessions = canvas.getByRole('link', { name: /^Get my sessions\s*get$/ });
    const userBase = canvas.getByRole('link', { name: 'UserBase' });

    // A hash alone lands nowhere in a new tab: a section renders only while its tag is open
    await expect(getMe).toHaveAttribute('href', '/docs/operations?operationTag=me#tag/me/get/me');
    await expect(userBase).toHaveAttribute('href', '/docs/schemas?schemaTag=data#/components/schemas/UserBase');
    await expect(getMe).toHaveAttribute('data-active', 'false');
    await expect(sessions).toHaveAttribute('data-active', 'true');
    await expect(userBase).toHaveAttribute('data-active', 'true');

    await step('operation row', async () => {
      openSidebarSheet();
      await userEvent.click(getMe);

      await waitFor(() => expect(getSection()).toBe('tag/me/get/me'));
      await expect(sheeter.getState().get(docsSidebarSheetId)).toBeUndefined();
      await expect(sidebarOnClose).toHaveBeenCalledTimes(1);
      // The click scrolls in place; the router stays where it was
      await expect(getRouter().state.location.pathname).toBe('/');
      await expect(getRouter().state.location.hash).toBe('');
    });

    await step('schema row', async () => {
      openSidebarSheet();
      await userEvent.click(userBase);

      await expect(sheeter.getState().get(docsSidebarSheetId)).toBeUndefined();
      await expect(sidebarOnClose).toHaveBeenCalledTimes(2);
      await expect(getRouter().state.location.hash).toBe('');
    });
  },
};

const renderOperation = (op: GenOperationSummary, isActive: boolean) => <OperationItem operation={op} isActive={isActive} />;

/** An expanded tag's link collapses it (drops operationTag) only at the tag itself; its chevron collapses it anywhere, in place. */
export const TagItemReclick: Story = {
  parameters: { app: { url: '/?q=keep&operationTag=me#tag/me/get/me' } },
  render: () => (
    <SidebarMenu className="w-64">
      {(['me', 'users'] as const).map((name) => (
        <CollapsibleTagItem
          key={name}
          type="operations"
          tag={{ name, count: operations.length }}
          items={operations}
          isExpanded
          isActive
          isAtTag={name === 'users'}
          isOnRoute
          activeItemIndex={name === 'me' ? 1 : -1}
          layoutId={name}
          renderItem={renderOperation}
          itemKey={(op) => `${name}-${op.hash}`}
        />
      ))}
    </SidebarMenu>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const me = await canvas.findByRole('link', { name: /^me/ });
    await expect(me).toHaveAttribute('aria-expanded', 'true');
    await expect(me).toHaveAttribute('href', '/docs/operations?q=keep&operationTag=me#tag/me');
    await expect(canvas.getByRole('link', { name: /^users/ })).toHaveAttribute('href', '/docs/operations?q=keep#tag/users');

    await userEvent.click(canvas.getAllByRole('button', { hidden: true })[0]);
    await waitFor(() => expect(getRouter().state.location.search).toEqual({ q: 'keep' }));
    const { location } = getRouter().state;
    await expect(location.pathname).toBe('/');
    await expect(location.hash).toBe('tag/me/get/me');
  },
};

const docPage = (id: string, name: string, parentId: string | null = null): DocPage => ({
  id,
  parentId,
  name,
  displayOrder: 0,
  renderMode: 'default',
  layout: 'default',
  draft: false,
  hidden: false,
  depth: parentId ? 1 : 0,
  headings: [],
});

const guideNode: PageNode = { page: docPage('guide', 'Guide'), children: [{ page: docPage('guide/setup', 'Setup', 'guide'), children: [] }] };
const guideExpanded = new Set(['guide']);
const pageSpyIds = [pageSectionId, 'later'];
const pageOnToggle = fn();

/** The page section wraps the content, as on a docs page, with a heading section far below the fold. */
function PageTreeSpyPage() {
  useScrollSpy(pageSpyIds);
  return (
    <div className="flex">
      <SidebarMenu className="sticky top-0 h-screen w-64 shrink-0">
        <PageBranch node={guideNode} variant="parent" activePageId="guide" expandedIds={guideExpanded} onToggle={pageOnToggle} />
      </SidebarMenu>
      <div id={`spy-${pageSectionId}`} className="flex-1">
        <div className="h-[150vh]" />
        <div id="spy-later" className="h-10">
          later
        </div>
        <div className="h-screen" />
      </div>
    </div>
  );
}

/** On an open parent page, a click further down scrolls back to the page itself; there, the next click collapses it. The chevron toggles anywhere, without navigating. */
export const PageBranchReclick: Story = {
  beforeEach: () => {
    pageOnToggle.mockClear();
  },
  render: () => <PageTreeSpyPage />,
  play: async ({ canvasElement }) => {
    const guide = await within(canvasElement).findByRole('link', { name: 'Guide' });

    // The store is shared across stories: a previous story's click scroll may still hold section updates
    await waitFor(() => expect(isProgrammaticScroll()).toBe(false), { timeout: 2000 });
    document.getElementById('spy-later')?.scrollIntoView({ behavior: 'instant' });
    await waitFor(() => expect(getSection()).toBe('later'));

    await userEvent.click(guide);
    await waitFor(() => expect(getSection()).toBe(pageSectionId));
    await expect(pageOnToggle).not.toHaveBeenCalled();

    await userEvent.click(guide);
    await expect(pageOnToggle).toHaveBeenCalledWith('guide');

    pageOnToggle.mockClear();
    const pathname = getRouter().state.location.pathname;
    await userEvent.click(within(canvasElement).getByRole('button', { hidden: true }));
    await expect(pageOnToggle).toHaveBeenCalledWith('guide');
    await expect(getRouter().state.location.pathname).toBe(pathname);
    await expect(guide).toHaveFocus();
  },
};

// ─── Responses and examples ──────────────────────────────────────────────────

const meDetail: GenOperationDetail = {
  operationId: 'getMe',
  responses: [
    response(200, 'Current user', {
      schema: schemas[0].schema,
      example: { id: 'u1' },
      headers: [{ name: 'X-Total-Count', description: 'Rows in the full list.' }],
    }),
    response(400, 'Bad request', { name: 'BadRequestError', ref: '#/components/responses/BadRequestError' }),
    response(404, 'Not found'),
  ],
};

/**
 * A success response is listed collapsed, in format view. Every error shares one row, which lists each status with its
 * text and, at the end of its label line, its body or that it has none.
 */
export const Responses: Story = {
  parameters: { app: { queryData: docsQueries([meDetail]) } },
  render: () => (
    <Suspense fallback="loading">
      <OperationResponses detail={meDetail} />
    </Suspense>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const ok = await canvas.findByRole('button', { name: /200\s*Current user/ });
    const errors = canvas.getByRole('button', { name: /4xx.*errors.*400.*404/ });
    for (const trigger of [ok, errors]) await expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await userEvent.click(ok);
    await expect(ok).toHaveAttribute('aria-expanded', 'true');
    await expect(await canvas.findByRole('radio', { name: /view_format/ })).toHaveAttribute('aria-checked', 'true');
    await expect(canvas.getByRole('radio', { name: /view_example/ })).toHaveAttribute('aria-checked', 'false');
    // A header a client acts on shows as a line, in the shape the error entries use
    await expect(canvas.getByText('X-Total-Count').closest('p')).toHaveTextContent(/header.*X-Total-Count.*Rows in the full list\./);

    await userEvent.click(errors);
    await expect(await canvas.findByText('The request fails validation.')).toBeVisible();
    await expect(canvas.getByRole('link', { name: 'ApiError' })).toHaveAttribute('href', '/docs/schemas?schemaTag=data#/components/schemas/ApiError');
    await expect(canvas.getByText(/no_response_body/)).toBeVisible();
  },
};

/** No responses: the responses empty state. */
export const ResponsesEmpty: Story = {
  parameters: { app: { queryData: docsQueries([]) } },
  render: () => (
    <Suspense fallback="loading">
      <OperationResponses detail={{ operationId: 'getMe', responses: [] }} />
    </Suspense>
  ),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(/no_responses_defined/)).toBeVisible();
  },
};

/**
 * The success response sheet lists only 2xx responses with an example, the first one open in example view; an
 * error response with an example stays on the operation page.
 */
export const Examples: Story = {
  parameters: { app: { queryData: docsQueries([meDetail]) } },
  render: () => (
    <Suspense fallback="loading">
      <OperationExamples operationId="getMe" tagName="me" />
    </Suspense>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const ok = await canvas.findByRole('button', { name: /200\s*Current user/ });
    await expect(canvas.queryByRole('button', { name: /400/ })).toBeNull();
    await expect(canvas.queryByRole('button', { name: /404/ })).toBeNull();

    await expect(ok).toHaveAttribute('aria-expanded', 'true');
    await expect(canvas.getByRole('radio', { name: /view_example/ })).toHaveAttribute('aria-checked', 'true');
  },
};

const errorOnlyDetail: GenOperationDetail = {
  operationId: 'getMe',
  responses: [response(200, 'Current user'), response(400, 'Bad request', { example: { message: 'bad' } })],
};

/** Without a 2xx example the examples view shows its empty state, even when an error response has one. */
export const ExamplesWithoutSuccessExample: Story = {
  parameters: { app: { queryData: docsQueries([errorOnlyDetail]) } },
  render: () => (
    <Suspense fallback="loading">
      <OperationExamples operationId="getMe" tagName="me" />
    </Suspense>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(await canvas.findByText(/no_examples_defined/)).toBeVisible();
    await expect(canvas.queryByRole('button', { name: /400/ })).toBeNull();
  },
};
