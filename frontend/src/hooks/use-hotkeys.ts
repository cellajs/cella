// review:reviewed by:flipvanhaaren (2026-12-12, a6525b52)

import { useEventListener } from '~/hooks/use-event-listener';

interface KeyboardModifiers {
  alt: boolean;
  ctrl: boolean;
  meta: boolean;
  mod: boolean;
  shift: boolean;
}

interface Hotkey extends KeyboardModifiers {
  key?: string;
}

const modifierKeys = ['alt', 'ctrl', 'meta', 'shift', 'mod'];

function parseHotkey(hotkey: string): Hotkey {
  const keys =
    hotkey === '+'
      ? ['+']
      : hotkey
          .toLowerCase()
          .split('+')
          .map((part) => part.trim());

  const modifiers: KeyboardModifiers = {
    alt: keys.includes('alt'),
    ctrl: keys.includes('ctrl'),
    meta: keys.includes('meta'),
    mod: keys.includes('mod'),
    shift: keys.includes('shift'),
  };

  const freeKey = keys.find((key) => !modifierKeys.includes(key));

  return { ...modifiers, key: freeKey };
}

function isExactHotkey(hotkey: Hotkey, event: KeyboardEvent): boolean {
  const { alt, ctrl, meta, mod, shift, key } = hotkey;
  const { altKey, ctrlKey, metaKey, shiftKey, key: pressedKey } = event;

  // `mod` is the platform's command key: it accepts Ctrl or Meta and skips their exact checks
  const modifierMatch = mod ? ctrlKey || metaKey : ctrl === ctrlKey && meta === metaKey;
  if (alt !== altKey || shift !== shiftKey || !modifierMatch) return false;

  const lowerKey = key?.toLowerCase();
  return !!lowerKey && (pressedKey.toLowerCase() === lowerKey || event.code.replace('Key', '').toLowerCase() === lowerKey);
}

/** @public */
export type HotkeyItem = [string, (event: KeyboardEvent) => void, { preventDefault?: boolean }?];

export function shouldFireEvent(event: KeyboardEvent, tagsToIgnore: string[]) {
  if (!(event.target instanceof HTMLElement)) return true;
  return !event.target.isContentEditable && !tagsToIgnore.includes(event.target.tagName);
}

const defaultIgnoredTags = ['INPUT', 'TEXTAREA', 'SELECT'];

// The browser activates these after the keydown: `defaultPrevented` cannot show the key as handled
const isNativeActivation = ({ key, target }: KeyboardEvent) =>
  target instanceof Element && ((key === 'Enter' && !!target.closest('a[href], button')) || (key === ' ' && !!target.closest('button')));

/** Listens on the window: a key that a handler on the document or below prevents is no shortcut. */
export function useHotkeys(hotkeys: HotkeyItem[], tagsToIgnore: string[] = defaultIgnoredTags) {
  useEventListener('keydown', (event) => {
    const { target } = event;
    // A key the focused control handles is not a shortcut
    if (event.defaultPrevented || isNativeActivation(event)) return;
    if (target instanceof HTMLElement && (target.isContentEditable || tagsToIgnore.some((tag) => target.closest(tag)))) return;

    for (const [hotkey, handler, options] of hotkeys) {
      if (!isExactHotkey(parseHotkey(hotkey), event)) continue;
      if (options ? options.preventDefault : true) event.preventDefault();
      handler(event);
    }
  });
}
