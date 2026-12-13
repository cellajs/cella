// review:flipvanhaaren status:reviewed (2026-12-13, 788ea92a)

import { Hono } from 'hono';
import { appConfig } from 'shared';
import { getEmailTemplates } from '#/lib/module';
import { renderChatText } from './chat-text';
import { emailPreviewList, previewData, previewPath, previewRequestDetails } from './preview-fixtures';
import { renderEmailPreview } from './render-preview';
import { escapeString } from './renderer/escape-string';

const app = new Hono();

app.get('/', (c) => {
  // Without a trailing slash, `./<name>` resolves beside this page, not below it: the base adds the last segment.
  const base = c.req.path.endsWith('/') ? './' : `./${c.req.path.split('/').pop()}/`;
  const rows = emailPreviewList()
    .map(({ template, variant }) => {
      const query = variant ? `&variant=${variant}` : '';
      const links = (path: string) => appConfig.languageCodes.map((lng) => `<a href="${base}${path}?lng=${lng}${query}">${lng}</a>`).join(' · ');
      const chat = template.chat ? ` · chat: ${links(`${template.name}/chat`)}` : '';
      return `<li><strong>${previewPath({ template, variant })}</strong>: ${links(template.name)}${chat}</li>`;
    })
    .join('\n');

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Email previews</title>
    <style>
      body { font: 14px system-ui, sans-serif; margin: 2rem; }
      li { margin: 0.4rem 0; }
      a { margin-right: 0.2rem; }
    </style>
  </head>
  <body>
    <h1>Email previews</h1>
    <ul>${rows}</ul>
  </body>
</html>`;

  return c.html(html);
});

app.get('/list', (c) => c.json({ names: emailPreviewList().map(previewPath), languages: appConfig.languageCodes }));

app.get('/:name', async (c) => {
  const name = c.req.param('name');
  const def = getEmailTemplates().get(name);
  if (!def) return c.text(`Unknown email preview: ${name}`, 404);

  const variant = c.req.query('variant') || undefined;
  if (!previewData(def, variant)) return c.text(`Unknown variant of email preview ${name}: ${variant}`, 404);

  const lng = c.req.query('lng') || appConfig.languageCodes[0];
  const placeholders = c.req.query('placeholders') === '1';

  const { html } = await renderEmailPreview(name, { lng, variant, placeholders });
  return c.html(html);
});

app.get('/:name/chat', (c) => {
  const name = c.req.param('name');
  const def = getEmailTemplates().get(name);
  if (!def) return c.text(`Unknown email preview: ${name}`, 404);
  if (!def.chat) return c.text(`No chat text for email preview ${name}`, 404);

  const variant = c.req.query('variant') || undefined;
  const data = previewData(def, variant);
  if (!data) return c.text(`Unknown variant of email preview ${name}: ${variant}`, 404);

  const lng = c.req.query('lng') || appConfig.languageCodes[0];
  const { body, formatted_body } = renderChatText(def.chat(lng, data.statics, previewRequestDetails));

  // `renderChatText` already escaped `formatted_body`: it is the HTML a Matrix client receives.
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Chat text: ${name}</title>
    <style>
      body { font: 14px system-ui, sans-serif; margin: 2rem; max-width: 40rem; }
      .message { border: 1px solid #ccc; border-radius: 6px; padding: 0 1rem; }
      small { color: #666; }
      pre { white-space: pre-wrap; }
    </style>
  </head>
  <body>
    <h1>${previewPath({ template: def, variant })}</h1>
    <div class="message">${formatted_body}</div>
    <p><small>Plain text and phone notification</small></p>
    <pre>${escapeString(body)}</pre>
  </body>
</html>`;

  return c.html(html);
});

/** Email preview routes for local authoring and Storybook template rendering. */
export const emailPreviewHandlers = app;
