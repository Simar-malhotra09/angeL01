import {
  foldedRanges,
  foldEffect,
  unfoldEffect,
  codeFolding,
} from "@codemirror/language";
import { RangeSetBuilder, type StateEffect } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import {
  findDropdownBlocks,
  type DropdownBlock,
} from "../markdown/dropdowns";

interface DecorationRange {
  from: number;
  to: number;
  decoration: Decoration;
}

function foldedRangeAt(
  view: EditorView,
  from: number,
  to: number,
): { from: number; to: number } | null {
  let found: { from: number; to: number } | null = null;
  foldedRanges(view.state).between(from, to, (rangeFrom, rangeTo) => {
    if (rangeFrom === from && rangeTo === to) {
      found = { from: rangeFrom, to: rangeTo };
    }
  });
  return found;
}

function toggleDropdown(view: EditorView, block: DropdownBlock): void {
  const openingLine = view.state.doc.line(block.openLine + 1);
  const closingLine = view.state.doc.line(block.closeLine + 1);
  const range = { from: openingLine.to, to: closingLine.to };
  const folded = foldedRangeAt(view, range.from, range.to);
  if (folded !== null) {
    view.dispatch({
      effects: unfoldEffect.of(folded),
      selection: { anchor: openingLine.to },
    });
    return;
  }

  const effects: StateEffect<{ from: number; to: number }>[] = [];
  foldedRanges(view.state).between(range.from, range.to, (from, to) => {
    if (from >= range.from && to <= range.to) {
      effects.push(unfoldEffect.of({ from, to }));
    }
  });
  effects.push(foldEffect.of(range));
  view.dispatch({
    effects,
    selection: { anchor: openingLine.to },
  });
}

export function toggleDropdownAtCursor(view: EditorView): boolean {
  const docText = view.state.doc.toString();
  const lineNumber = view.state.doc.lineAt(view.state.selection.main.head).number - 1;
  const block = findDropdownBlocks(docText).find(
    (candidate) => candidate.openLine === lineNumber,
  );
  if (block === undefined) {
    return false;
  }
  toggleDropdown(view, block);
  return true;
}

export function jumpPastDropdownAtCursor(view: EditorView): boolean {
  const lineNumber = view.state.doc.lineAt(view.state.selection.main.head).number - 1;
  const block = findDropdownBlocks(view.state.doc.toString()).find(
    (candidate) => candidate.openLine === lineNumber,
  );
  if (block === undefined) {
    return false;
  }

  const nextLineNumber = block.closeLine + 2;
  const position =
    nextLineNumber <= view.state.doc.lines
      ? view.state.doc.line(nextLineNumber).from
      : view.state.doc.length;
  view.dispatch({ selection: { anchor: position } });
  return true;
}

export function returnToDropdownLabel(view: EditorView): boolean {
  const lineNumber = view.state.doc.lineAt(view.state.selection.main.head).number - 1;
  const block = findDropdownBlocks(view.state.doc.toString()).find(
    (candidate) => candidate.closeLine + 1 === lineNumber,
  );
  if (block === undefined) {
    return false;
  }

  view.dispatch({
    selection: { anchor: view.state.doc.line(block.openLine + 1).from },
  });
  return true;
}

export function collapseAllDropdowns(view: EditorView): boolean {
  const blocks = findDropdownBlocks(view.state.doc.toString());
  if (blocks.length === 0) {
    return false;
  }

  const topLevelBlocks = blocks.filter(
    (block) =>
      !blocks.some(
        (parent) =>
          parent.openLine < block.openLine && parent.closeLine > block.closeLine,
      ),
  );
  const effects: StateEffect<{ from: number; to: number }>[] = [];
  let selectionPosition: number | null = null;

  for (const block of topLevelBlocks) {
    const openingLine = view.state.doc.line(block.openLine + 1);
    const closingLine = view.state.doc.line(block.closeLine + 1);
    const range = { from: openingLine.to, to: closingLine.to };
    if (foldedRangeAt(view, range.from, range.to) !== null) {
      continue;
    }

    foldedRanges(view.state).between(range.from, range.to, (from, to) => {
      if (from >= range.from && to <= range.to) {
        effects.push(unfoldEffect.of({ from, to }));
      }
    });
    effects.push(foldEffect.of(range));

    if (
      view.state.selection.ranges.some(
        (selection) => selection.from <= range.to && selection.to >= range.from,
      )
    ) {
      selectionPosition ??= openingLine.to;
    }
  }

  if (effects.length > 0) {
    view.dispatch({
      effects,
      ...(selectionPosition !== null
        ? { selection: { anchor: selectionPosition } }
        : {}),
    });
  }
  return true;
}

function lineClasses(view: EditorView): Map<number, Set<string>> {
  const classes = new Map<number, Set<string>>();
  const add = (line: number, className: string): void => {
    const lineClasses = classes.get(line) ?? new Set<string>();
    lineClasses.add(className);
    classes.set(line, lineClasses);
  };

  for (const block of findDropdownBlocks(view.state.doc.toString())) {
    add(block.openLine, "cm-dropdown-summary");
    const openingLine = view.state.doc.line(block.openLine + 1);
    const closingLine = view.state.doc.line(block.closeLine + 1);
    const collapsed = foldedRangeAt(view, openingLine.to, closingLine.to) !== null;
    add(
      block.openLine,
      collapsed ? "cm-dropdown-summary-collapsed" : "cm-dropdown-summary-open",
    );

    const selectionTouchesClose = view.state.selection.ranges.some(
      (selection) => selection.from <= closingLine.to && selection.to >= closingLine.from,
    );
    if (!selectionTouchesClose) {
      add(block.closeLine, "cm-dropdown-close-hidden");
    }

    if (!collapsed) {
      for (let line = block.openLine + 1; line < block.closeLine; line += 1) {
        add(line, "cm-dropdown-content");
        if (line === block.openLine + 1) {
          add(line, "cm-dropdown-content-start");
        }
        if (line === block.closeLine - 1) {
          add(line, "cm-dropdown-content-end");
        }
      }
      if (block.closeLine + 1 < view.state.doc.lines) {
        add(block.closeLine + 1, "cm-dropdown-after");
      }
    }
  }
  return classes;
}

function buildDropdownDecorations(view: EditorView): DecorationSet {
  const specs: DecorationRange[] = [];
  const classes = lineClasses(view);
  const blocks = findDropdownBlocks(view.state.doc.toString());

  for (const [lineNumber, lineClasses] of classes) {
    const line = view.state.doc.line(lineNumber + 1);
    specs.push({
      from: line.from,
      to: line.from,
      decoration: Decoration.line({ class: Array.from(lineClasses).join(" ") }),
    });
  }

  for (const block of blocks) {
    const line = view.state.doc.line(block.openLine + 1);
    const openMatch = /^(\s*)::>/.exec(line.text);
    if (openMatch === null) {
      continue;
    }
    const markerFrom = line.from + (openMatch[1]?.length ?? 0);
    const closingLine = view.state.doc.line(block.closeLine + 1);
    const selectionTouchesClose = view.state.selection.ranges.some(
      (selection) => selection.from <= closingLine.to && selection.to >= closingLine.from,
    );
    if (!selectionTouchesClose) {
      specs.push({
        from: closingLine.from,
        to: closingLine.to,
        decoration: Decoration.replace({}),
      });
    }

    const markerTo = markerFrom + 3;
    const selectionTouchesMarker = view.state.selection.ranges.some(
      (selection) => selection.from <= markerTo && selection.to >= markerFrom,
    );
    if (selectionTouchesMarker) {
      continue;
    }
    specs.push({
      from: markerFrom,
      to: markerTo,
      decoration: Decoration.replace({}),
    });
  }

  specs.sort((a, b) => a.from - b.from || a.to - b.to);
  const builder = new RangeSetBuilder<Decoration>();
  for (const spec of specs) {
    builder.add(spec.from, spec.to, spec.decoration);
  }
  return builder.finish();
}

const dropdownDecorations = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = buildDropdownDecorations(view);
    }

    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged || update.selectionSet) {
        this.decorations = buildDropdownDecorations(update.view);
        return;
      }
      if (
        update.transactions.some((transaction) =>
          transaction.effects.some(
            (effect) => effect.is(foldEffect) || effect.is(unfoldEffect),
          ),
        )
      ) {
        this.decorations = buildDropdownDecorations(update.view);
      }
    }
  },
  { decorations: (instance) => instance.decorations },
);

const toggleDropdownOnClick = EditorView.domEventHandlers({
  click: (event, view) => {
    const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (position === null) {
      return false;
    }
    const lineNumber = view.state.doc.lineAt(position).number - 1;
    const block = findDropdownBlocks(view.state.doc.toString()).find(
      (candidate) => candidate.openLine === lineNumber,
    );
    if (block === undefined) {
      return false;
    }
    event.preventDefault();
    toggleDropdown(view, block);
    return true;
  },
});

export const dropdownExtension = [
  codeFolding({ placeholderText: "" }),
  dropdownDecorations,
  toggleDropdownOnClick,
];
