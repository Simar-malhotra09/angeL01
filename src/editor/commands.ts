import { EditorSelection } from "@codemirror/state";
import type { Command, EditorView } from "@codemirror/view";
import { getCM } from "@replit/codemirror-vim";
import {
  toggleBold,
  toggleItalic,
  toggleStrike,
  makeToggleHeading,
  insertLink,
  toggleCodeBlock,
} from "./formatting-commands";
import { encloseSelection } from "./enclose-command";
import { dropdownFromLine } from "./dropdown-command";
import { collapseAllDropdowns } from "./dropdowns";
import { annotateRomaji } from "./romaji-command";
import { BUCKETS, type BucketId } from "../highlights/buckets";
import { toggleHighlightCardLayout } from "../highlights/card-layout";
import {
  addHighlightEffect,
  findHighlightAt,
  removeHighlightEffect,
  type Highlight,
} from "../highlights/highlight-field";

export interface PaletteCommand {
  id: string;
  label: string;
  keys: string;
  run: Command;
}

export interface PaletteTab {
  label: string;
  commands: PaletteCommand[];
}

function highlightSelection(bucket: BucketId): Command {
  return (view) => {
    const range = view.state.selection.main;
    if (range.empty) {
      return false;
    }
    view.dispatch({
      effects: addHighlightEffect.of({
        id: crypto.randomUUID(),
        from: range.from,
        to: range.to,
        bucket,
        createdAt: Date.now(),
      }),
      selection: EditorSelection.cursor(range.from),
    });
    return true;
  };
}

function flattenSelection(): Command {
  return (view) => {
    const range = view.state.selection.main;
    if (range.empty) {
      return false;
    }
    let text = view.state.sliceDoc(range.from, range.to);
    // find if a line is fully filled as per the view width
    // if so, continue
    // if not, find the next '.'
    // if yes, use as much of the space in prev line as left,
    // or essentially, remove the \n in their middle.
    // Keep going with this line until end.
    text = text.split("\n").join("");
    view.dispatch({
      changes: {
        from: range.from,
        to: range.to,
        insert: text,
      },
      selection: EditorSelection.cursor(range.from),
    });
    return true;
  };
}

// Wrap column in characters for the current DOM width of the editor.
function viewWrapColumn(view: EditorView): number {
  const style = getComputedStyle(view.contentDOM);
  const pad =
    (parseFloat(style.paddingLeft) || 0) +
    (parseFloat(style.paddingRight) || 0);
  const width = view.contentDOM.clientWidth - pad;
  // probe with prose-like text, not "0": average glyph+space width is what
  // determines how much text fits, and "0" skews it
  const sample = "the quick brown fox jumps over the lazy dog ".repeat(3);
  const probe = document.createElement("span");
  probe.textContent = sample;
  probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre;";
  probe.style.fontFamily = style.fontFamily;
  probe.style.fontSize = style.fontSize;
  view.contentDOM.appendChild(probe);
  const ch = probe.getBoundingClientRect().width / sample.length || 8;
  probe.remove();
  return Math.max(1, Math.floor(width / ch));
}

const reflowSelection: Command = (view) => {
  const cm = getCM(view);
  if (!cm) return false;
  const { state } = view;
  const main = state.selection.main;
  let fromLine = state.doc.lineAt(main.from);
  let toLine = state.doc.lineAt(main.to);
  if (main.empty) {
    // no selection: expand to the surrounding paragraph (blank-line delimited)
    while (
      fromLine.number > 1 &&
      state.doc.line(fromLine.number - 1).text.trim() !== ""
    )
      fromLine = state.doc.line(fromLine.number - 1);
    while (
      toLine.number < state.doc.lines &&
      state.doc.line(toLine.number + 1).text.trim() !== ""
    )
      toLine = state.doc.line(toLine.number + 1);
  }
  cm.hardWrap({
    from: fromLine.number - 1, // vim rows are 0-based
    to: toLine.number - 1,
    column: viewWrapColumn(view),
  });
  console.log("reflow", {
    column: viewWrapColumn(view),
    fromLine: fromLine.number,
    toLine: toLine.number,
    avail: view.contentDOM.clientWidth,
  });
  return true;
};

const removeHighlight: Command = (view) => {
  const highlight = findHighlightAt(view.state, view.state.selection.main.head);
  if (!highlight) {
    return false;
  }
  view.dispatch({ effects: removeHighlightEffect.of(highlight.id) });
  return true;
};

function highlightPaletteCommands(
  editNote: (highlight: Highlight) => void,
): PaletteCommand[] {
  const bucketCommands = BUCKETS.map((bucket, index) => ({
    id: `highlight-${bucket.id}`,
    label: `Highlight: ${bucket.label}`,
    keys: `Mod-Alt-Shift-${index + 1}`,
    run: highlightSelection(bucket.id),
  }));
  return [
    ...bucketCommands,
    {
      id: "highlight-remove",
      label: "Remove Highlight",
      keys: "Mod-Alt-Shift-0",
      run: removeHighlight,
    },
    {
      id: "highlight-note",
      label: "Note on Highlight",
      keys: "Mod-Alt-Shift-n",
      run: (view) => {
        const highlight = findHighlightAt(
          view.state,
          view.state.selection.main.head,
        );
        if (!highlight) {
          return false;
        }
        editNote(highlight);
        return true;
      },
    },
    {
      id: "highlight-layout-toggle",
      label: "Toggle Sticky Cards",
      keys: "Mod-Alt-Shift-s",
      run: () => {
        toggleHighlightCardLayout();
        return true;
      },
    },
  ];
}

export function createPaletteCommands(
  fileInput: HTMLInputElement,
  editNote: (highlight: Highlight) => void,
): (PaletteCommand | PaletteTab)[] {
  return [
    { id: "bold", label: "Bold", keys: "Mod-b", run: toggleBold },
    { id: "italic", label: "Italic", keys: "Mod-i", run: toggleItalic },
    {
      id: "strikethrough",
      label: "Strikethrough",
      keys: "Mod-Shift-s",
      run: toggleStrike,
    },
    {
      id: "heading-1",
      label: "Heading 1",
      keys: "Mod-Alt-1",
      run: makeToggleHeading(1),
    },
    {
      id: "heading-2",
      label: "Heading 2",
      keys: "Mod-Alt-2",
      run: makeToggleHeading(2),
    },
    {
      id: "heading-3",
      label: "Heading 3",
      keys: "Mod-Alt-3",
      run: makeToggleHeading(3),
    },
    {
      id: "insert-link",
      label: "Insert Link",
      keys: "Mod-Alt-k",
      run: insertLink,
    },
    {
      id: "code-block",
      label: "Code Block",
      keys: "Mod-Alt-g",
      run: toggleCodeBlock,
    },
    {
      id: "enclose-selection",
      label: "Enclose Selection",
      keys: "Mod-Alt-s",
      run: encloseSelection,
    },
    {
      id: "dropdown-from-line",
      label: "Turn Line into Dropdown",
      keys: "Mod-Alt-d",
      run: dropdownFromLine,
    },
    {
      id: "dropdown-collapse-all",
      label: "Collapse All Dropdowns",
      keys: "Alt-0",
      run: collapseAllDropdowns,
    },
    {
      id: "romaji-annotate",
      label: "Romaji Annotate",
      keys: "Mod-Alt-r",
      run: annotateRomaji,
    },
    {
      id: "insert-image",
      label: "Insert Image",
      keys: "Mod-Shift-m",
      run: () => {
        fileInput.click();
        return true;
      },
    },
    {
      id: "flatten-text",
      label: "Flatten Text",
      keys: "Mod-Shift-f",
      run: flattenSelection(),
    },
    {
      id: "reflow-view",
      label: "Reflow to View Width",
      keys: "Mod-Alt-f",
      run: reflowSelection,
    },
    { label: "Highlights", commands: highlightPaletteCommands(editNote) },
  ];
}
