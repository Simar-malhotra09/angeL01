import { EditorSelection } from "@codemirror/state";
import type { Command } from "@codemirror/view";

export const dropdownFromLine: Command = (view) => {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const indentation = /^(\s*)/.exec(line.text)?.[1] ?? "";
  const label = line.text.slice(indentation.length);
  if (label.trim().length === 0) {
    return false;
  }

  const opening = `${indentation}::> ${label}`;
  const replacement = `${opening}\n${indentation}\n${indentation}<::`;
  const cursor = line.from + opening.length + 1 + indentation.length;

  view.dispatch({
    changes: { from: line.from, to: line.to, insert: replacement },
    selection: EditorSelection.cursor(cursor),
  });
  return true;
};
