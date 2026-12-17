// review:unreviewed

import { baseKeymap, chainCommands, splitBlock, toggleMark } from 'prosemirror-commands';
import { history, redo, undo } from 'prosemirror-history';
import { InputRule, inputRules } from 'prosemirror-inputrules';
import { keymap } from 'prosemirror-keymap';
import type { MarkType, Schema } from 'prosemirror-model';
import { liftListItem, sinkListItem, splitListItem } from 'prosemirror-schema-list';
import { type Command, type EditorState, Selection, TextSelection } from 'prosemirror-state';

const cursorOf = (state: EditorState) => (state.selection instanceof TextSelection ? state.selection.$cursor : null);

/** In a heading, the text after the caret goes on as a paragraph; at its start, an empty paragraph comes above it. */
const splitHeading: Command = (state, dispatch) => {
  const { $from, $to, empty } = state.selection;
  if ($from.parent.type.name !== 'heading' || !$from.sameParent($to)) return false;
  if (empty && $from.parentOffset === 0 && $from.parent.content.size > 0) {
    dispatch?.(state.tr.insert($from.before(), state.schema.node('paragraph')).scrollIntoView());
    return true;
  }
  const tr = state.tr.deleteSelection();
  tr.split(tr.mapping.map($from.pos), 1, [{ type: state.schema.nodes.paragraph }]);
  dispatch?.(tr.scrollIntoView());
  return true;
};

/** Enter on an empty item of the outer list ends the list there and goes on in a paragraph. */
const leaveList: Command = (state, dispatch) => {
  const $cursor = cursorOf(state);
  if ($cursor?.parent.type.name !== 'itemText' || $cursor.parent.content.size > 0 || $cursor.depth !== 3 || $cursor.node(2).childCount > 1)
    return false;
  const list = $cursor.node(1);
  const index = $cursor.index(1);
  const items = Array.from({ length: list.childCount }, (_, at) => list.child(at));
  const { start: first } = list.attrs;
  const before = index > 0 ? [list.type.create(list.attrs, items.slice(0, index))] : [];
  // A numbered list counts on below the paragraph
  const after = items.slice(index + 1);
  const below = after.length ? [list.type.create({ ...list.attrs, start: first === null ? null : first + index }, after)] : [];
  const paragraph = state.schema.node('paragraph');
  const start = $cursor.before(1);
  const tr = state.tr.replaceWith(start, $cursor.after(1), [...before, paragraph, ...below]);
  tr.setSelection(TextSelection.create(tr.doc, start + (before[0]?.nodeSize ?? 0) + 1));
  dispatch?.(tr.scrollIntoView());
  return true;
};

/** Backspace at the start of a text joins it to the text above, as Delete at the end does with the one below. */
const joinTexts =
  (direction: 'up' | 'down'): Command =>
  (state, dispatch) => {
    const $cursor = cursorOf(state);
    if (!$cursor || $cursor.parentOffset !== (direction === 'up' ? 0 : $cursor.parent.content.size)) return false;
    const edge = state.doc.resolve(direction === 'up' ? $cursor.before() : $cursor.after());
    const other = Selection.findFrom(edge, direction === 'up' ? -1 : 1, true);
    // Texts at another depth, such as a nested item, stay apart
    if (!other || other.$from.depth !== $cursor.depth) return true;
    const [$above, $below] = direction === 'up' ? [other.$to, $cursor] : [$cursor, other.$from];
    // Without text in the upper block, the lower one stays what it is, such as a heading
    const [from, to] = $above.depth === 1 && !$above.parent.content.size ? [$above.before(), $above.after()] : [$above.pos, $below.pos];
    dispatch?.(state.tr.delete(from, to).scrollIntoView());
    return true;
  };

/** Only one block or item is left, without text. */
const isEmpty = ({ doc }: EditorState) => {
  const block = doc.firstChild;
  return doc.textContent === '' && doc.childCount === 1 && !!block && (block.isTextblock || block.childCount === 1);
};

function markRule(pattern: RegExp, mark: MarkType) {
  return new InputRule(pattern, (state, match, start, end) => {
    const marks = mark.create().addToSet(state.doc.resolve(start).marks());
    return state.tr.replaceWith(start, end, state.schema.text(match[1], marks)).removeStoredMark(mark);
  });
}

interface KeyActions {
  save: () => void;
  cancel: () => void;
}

/** Keys of an open block: Mod+Enter saves, Escape drops the change, and Backspace in an emptied block removes it. */
export function blockPlugins(schema: Schema, { save, cancel }: KeyActions) {
  const { strong, emphasis, code } = schema.marks;
  const { item } = schema.nodes;
  const isCell = schema.topNodeType.name === 'cellDoc';
  const run =
    (action: () => void): Command =>
    (_state, dispatch) => {
      if (dispatch) action();
      return true;
    };
  return [
    inputRules({ rules: [markRule(/`([^`]+)`$/, code), markRule(/\*\*([^*]+)\*\*$/, strong)] }),
    history(),
    keymap({
      'Mod-Enter': run(save),
      Escape: run(cancel),
      'Mod-z': undo,
      'Mod-Shift-z': redo,
      'Mod-y': redo,
      'Mod-b': toggleMark(strong),
      'Mod-i': toggleMark(emphasis),
      'Mod-e': toggleMark(code),
      Enter: isCell ? () => true : chainCommands(leaveList, liftEmptyItem(item), splitListItem(item), splitHeading, splitBlock),
      'Shift-Enter': () => true,
      Tab: chainCommands(sinkListItem(item), () => true),
      'Shift-Tab': chainCommands(liftNestedItem(item), () => true),
      Backspace: chainCommands((state, dispatch) => !isCell && isEmpty(state) && run(save)(state, dispatch), joinTexts('up')),
      Delete: joinTexts('down'),
    }),
    keymap(baseKeymap),
  ];
}

/** Lifts an item out of a nested list; the outer list has no level above it. */
const liftNestedItem =
  (item: Schema['nodes'][string]): Command =>
  (state, dispatch) =>
    state.selection.$from.depth > 3 && liftListItem(item)(state, dispatch);

const liftEmptyItem =
  (item: Schema['nodes'][string]): Command =>
  (state, dispatch) =>
    state.selection.$from.parent.content.size === 0 && liftNestedItem(item)(state, dispatch);
