// review:unreviewed

import { html } from 'hono/html';
import { appConfig } from 'shared';
import { presentationSubject } from 'shared/embedded-presentation';
import type { RequestContext } from '#/core/context';
import { i18n } from '#/lib/i18n';
import { anyFrameAncestor, protocolPage, refusalPage } from '#/lib/protocol-page';

/** Where the launch page posts the launch and the stored value, same-origin. */
const ltiFinishUrl = () => `${appConfig.apiAuthUrl}/lti/finish`;

/** A put or get of the launch value: `sessionStorage` first, then platform storage (LTI postMessage Storage 0.1). */
export type StorageExchange = {
  /** `_parent`, or the name of a frame of the parent; absent when the platform named none. */
  target?: string;
  /** The authorization endpoint's origin: the only origin the message goes to and takes an answer from. */
  origin: string;
  /** The platform's page origin, when the connection recorded it; Canvas frames the LTI tool from that origin. */
  pageOrigin?: string;
  key: string;
} & (
  | {
      subject: 'lti.put_data';
      value: string;
      /** Where the browser goes once the platform stored the value. */
      next: string;
    }
  | {
      subject: 'lti.get_data';
      /** The fields the page posts to `ltiFinishUrl`, beside the read value in `storage_value`. */
      fields: Record<string, string>;
    }
);

/**
 * Outside a frame the script only shows the unframed text.
 * In a frame it first asks the platform how the app presents itself: a platform that knows the question keeps its loader over the frame until the app says ready.
 */
const storageScript = `const output = document.getElementById('status');
const data = JSON.parse(output.dataset.exchange);
const put = data.value !== undefined;
const refuse = () => { output.textContent = data.refusal; };
const proceed = (value) => {
  if (put) return window.location.replace(data.next);
  document.forms[0].elements.storage_value.value = value;
  document.forms[0].submit();
};
const ownStorage = () => {
  try {
    if (put) {
      sessionStorage.setItem(data.key, data.value);
      return sessionStorage.getItem(data.key) === data.value ? data.value : null;
    }
    const value = sessionStorage.getItem(data.key);
    sessionStorage.removeItem(data.key);
    return value;
  } catch {
    return null;
  }
};
const targetFrame = () => {
  try {
    return data.target === '_parent' ? window.parent : data.target && window.parent.frames[data.target];
  } catch {
    return undefined;
  }
};
const platformStorage = () => {
  const frame = targetFrame();
  if (!frame || frame === window) return refuse();
  const messageId = crypto.randomUUID();
  const timer = setTimeout(refuse, 10000);
  window.addEventListener('message', (event) => {
    const reply = event.data;
    if (event.origin !== data.origin || !reply || reply.subject !== data.subject + '.response' || reply.message_id !== messageId) return;
    clearTimeout(timer);
    if (reply.error || reply.key !== data.key || (!put && typeof reply.value !== 'string')) return refuse();
    proceed(reply.value);
  });
  const message = { subject: data.subject, message_id: messageId, key: data.key };
  if (put) message.value = data.value;
  frame.postMessage(message, data.origin);
};
if (window.parent === window) output.textContent = data.unframed;
else {
  window.parent.postMessage({ subject: '${presentationSubject}', message_id: 'launch' }, '*');
  const held = ownStorage();
  if (held) proceed(held);
  else platformStorage();
}`;

/** The login or launch storage page, which only the connection's own platform may frame. */
export const storagePage = (ctx: RequestContext, exchange: StorageExchange) => {
  const data = JSON.stringify({
    ...exchange,
    fields: undefined,
    pageOrigin: undefined,
    refusal: i18n.t('backend:lti.state_not_kept'),
    unframed: i18n.t('backend:lti.not_framed'),
  });
  const form =
    exchange.subject === 'lti.get_data'
      ? html`<form method="post" action="${ltiFinishUrl()}">
      ${Object.entries(exchange.fields).map(([name, value]) => html`<input type="hidden" name="${name}" value="${value}" />`)}
      <input type="hidden" name="storage_value" value="" />
    </form>`
      : '';
  const body = html`<p id="status" data-exchange="${data}"></p>
    ${form}`;
  const frameAncestors = exchange.pageOrigin ? `${exchange.origin} ${exchange.pageOrigin}` : exchange.origin;
  return protocolPage(ctx, { body, script: storageScript, frameAncestors, formAction: "'self'" });
};

/** A refused launch step's page, which any platform may frame: it holds no script, form or session. */
export const launchStepRefusalPage = (ctx: RequestContext, err: unknown) => refusalPage(ctx, err, anyFrameAncestor);
