// review:reviewed by:flipvanhaaren (2026-12-12, 0e61fea8)

import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useState } from 'react';
import { appConfig, servicePaths } from 'shared';

interface EmailPreviewArgs {
  lng: string;
  placeholders: boolean;
}

const devEmails = `${servicePaths.backend}/dev/emails`;
const textStyle = { font: '14px system-ui, sans-serif' };

const readOk = (res: Response) => {
  if (!res.ok) throw new Error(`Backend responded ${res.status}`);
  return res;
};

/** Renders backend email HTML through the same-origin `devEmails` proxy in `.storybook/main.ts`, picked from its `/list`. */
const EmailPreview = ({ lng, placeholders }: EmailPreviewArgs) => {
  const [names, setNames] = useState<string[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const current = picked ?? names[0];

  useEffect(() => {
    fetch(`${devEmails}/list`)
      .then(readOk)
      .then((res) => res.json() as Promise<{ names: string[] }>)
      .then((list) => setNames(list.names))
      .catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    if (!current) return;
    let active = true;
    setHtml(null);

    // A preview path can carry its own `?variant=`, so the query joins through URL.
    const url = new URL(`${devEmails}/${current}`, window.location.origin);
    url.searchParams.set('lng', lng);
    url.searchParams.set('placeholders', placeholders ? '1' : '0');
    fetch(url)
      .then(readOk)
      .then((res) => res.text())
      .then((text) => active && setHtml(text))
      .catch((err) => active && setError(err.message));

    return () => {
      active = false;
    };
  }, [current, lng, placeholders]);

  if (error) {
    return (
      <div style={{ ...textStyle, color: '#b00', padding: '1rem' }}>
        Could not load email preview: {error}.<br />
        Start the dev backend with <code>pnpm dev</code>.
      </div>
    );
  }

  return (
    <>
      <select aria-label="Email" value={current ?? ''} onChange={(event) => setPicked(event.target.value)} style={{ ...textStyle, margin: '0.5rem' }}>
        {names.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
      {html === null ? (
        <div style={{ ...textStyle, padding: '1rem' }}>Loading…</div>
      ) : (
        <iframe title={`${current} (${lng})`} srcDoc={html} style={{ width: '100%', height: '80vh', border: 0 }} />
      )}
    </>
  );
};

const meta = {
  title: 'Emails/Email templates',
  component: EmailPreview,
  tags: ['!test', '!autodocs'],
  parameters: { layout: 'fullscreen' },
  argTypes: {
    lng: { options: appConfig.languageCodes, control: { type: 'radio' } },
    placeholders: { control: 'boolean' },
  },
  args: { lng: appConfig.languageCodes[0], placeholders: false },
} satisfies Meta<typeof EmailPreview>;

export default meta;

export const Templates: StoryObj<typeof meta> = {};
