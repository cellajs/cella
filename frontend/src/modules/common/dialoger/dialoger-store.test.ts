// review:unreviewed

// @vitest-environment jsdom
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lastTriggerRef } from '~/modules/common/overlay/trigger-focus';
import { type DialogData, dialoger } from './dialoger-store';

const dialog = (id: number | string, data: Partial<DialogData> = {}): DialogData => ({ id, triggerRef: createRef(), ...data });

const openIds = () => dialoger.getState().dialogs.flatMap((d) => (d.open ? [d.id] : []));

describe('dialoger store', () => {
  beforeEach(() => {
    dialoger.setState({ dialogs: [] });
    lastTriggerRef.current = null;
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('keeps the defaults for options passed as undefined', () => {
    dialoger.getState().create(null, dialog('a', { drawerOnMobile: undefined }));

    expect(dialoger.getState().get('a')).toMatchObject({ drawerOnMobile: true });
  });

  it('removes only the dialog with id 0', () => {
    dialoger.getState().create(null, dialog(0));
    dialoger.getState().create(null, dialog(1));

    dialoger.getState().remove(0);

    expect(openIds()).toEqual([1]);
  });

  it('blurs a focused button and stashes it as the focus fallback', () => {
    const button = document.body.appendChild(document.createElement('button'));
    button.focus();

    dialoger.getState().create(null, dialog('a'));

    expect(lastTriggerRef.current).toBe(button);
    expect(document.activeElement).not.toBe(button);
  });
});
