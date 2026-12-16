import { RangeSetBuilder, type SelectionRange } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { getCM } from "@replit/codemirror-vim";
import { parseHeading } from "../markdown/headings";
import { LINK_RE } from "../markdown/links";

const markDeco = Decoration.mark({ class: "cm-md-mark" });
const hiddenDeco = Decoration.replace({});
const boldTextDeco = Decoration.mark({ class: "cm-md-bold" });
const codeBlockDecos = {
  plain: Decoration.line({ class: "cm-md-codeblock" }),
  start: Decoration.line({
    class: "cm-md-codeblock cm-md-codeblock-start",
  }),
  end: Decoration.line({
    class: "cm-md-codeblock cm-md-codeblock-end",
  }),
  solo: Decoration.line({
    class: "cm-md-codeblock cm-md-codeblock-start cm-md-codeblock-end",
  }),
};
const italicTextDeco = Decoration.mark({ class: "cm-md-italic" });
const strikeTextDeco = Decoration.mark({ class: "cm-md-strike" });
const imageLabelDeco = Decoration.mark({ class: "cm-md-image-label" });
const linkLabelDeco = Decoration.mark({ class: "cm-md-link-label" });
const romajiTextDeco = Decoration.mark({ class: "cm-md-romaji" });
const headingLineDeco = [1, 2, 3].map((level) =>
  Decoration.line({ class: `cm-md-heading-${level}` }),
);

const BOLD_RE = /\*\*(.+?)\*\*/g;
const ITALIC_RE = /(?<!\*)\*([^\n*]+)\*(?!\*)/g;
const UNDERSCORE_ITALIC_RE = /(?<!\w)_([^\n_]+)_(?!\w)/g;
const STRIKE_RE = /(?<!~)~([^\n~]+)~(?!~)/g;

function normalizeUnderscoreItalics(lineText: string): string {
  UNDERSCORE_ITALIC_RE.lastIndex = 0;
  return lineText.replace(UNDERSCORE_ITALIC_RE, (_match, inner: string) => `*${inner}*`);
}
const IMAGE_RE = /!\[([^\]]*)\]\(image:[a-zA-Z0-9-]+\)/g;
const RUBY_RE = /\{([^{}|\n]+)\|([^{}|\n]*)\}/g;

interface DecoSpec {
  from: number;
  to: number;
  deco: Decoration;
}

function touchesSelection(ranges: readonly SelectionRange[], from: number, to: number): boolean {
  return ranges.some((range) => range.from <= to && range.to >= from);
}

function markerDeco(active: boolean): Decoration {
  return active ? markDeco : hiddenDeco;
}

function collectLineSpecs(
  lineFrom: number,
  lineTo: number,
  lineText: string,
  selectionRanges: readonly SelectionRange[],
): DecoSpec[] {
  const specs: DecoSpec[] = [];

  const heading = parseHeading(lineText);
  if (heading) {
    const level = heading.level;
    const markerEnd = lineFrom + level + 1;
    const active = touchesSelection(selectionRanges, lineFrom, lineTo);
    specs.push(
      { from: lineFrom, to: lineFrom, deco: headingLineDeco[level - 1]! },
      { from: lineFrom, to: markerEnd, deco: markerDeco(active) },
    );
  }

  BOLD_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = BOLD_RE.exec(lineText)) !== null) {
    const start = lineFrom + match.index;
    const innerStart = start + 2;
    const innerEnd = innerStart + match[1]!.length;
    const end = innerEnd + 2;
    const active = touchesSelection(selectionRanges, start, end);
    specs.push(
      { from: start, to: innerStart, deco: markerDeco(active) },
      { from: innerStart, to: innerEnd, deco: boldTextDeco },
      { from: innerEnd, to: end, deco: markerDeco(active) },
    );
  }

  const italicSource = normalizeUnderscoreItalics(lineText);
  ITALIC_RE.lastIndex = 0;
  while ((match = ITALIC_RE.exec(italicSource)) !== null) {
    const start = lineFrom + match.index;
    const innerStart = start + 1;
    const innerEnd = innerStart + match[1]!.length;
    const end = innerEnd + 1;
    const active = touchesSelection(selectionRanges, start, end);
    specs.push(
      { from: start, to: innerStart, deco: markerDeco(active) },
      { from: innerStart, to: innerEnd, deco: italicTextDeco },
      { from: innerEnd, to: end, deco: markerDeco(active) },
    );
  }

  STRIKE_RE.lastIndex = 0;
  while ((match = STRIKE_RE.exec(lineText)) !== null) {
    const start = lineFrom + match.index;
    const innerStart = start + 1;
    const innerEnd = innerStart + match[1]!.length;
    const end = innerEnd + 1;
    const active = touchesSelection(selectionRanges, start, end);
    specs.push(
      { from: start, to: innerStart, deco: markerDeco(active) },
      { from: innerStart, to: innerEnd, deco: strikeTextDeco },
      { from: innerEnd, to: end, deco: markerDeco(active) },
    );
  }

  IMAGE_RE.lastIndex = 0;
  while ((match = IMAGE_RE.exec(lineText)) !== null) {
    const start = lineFrom + match.index;
    const labelStart = start + 2;
    const labelEnd = labelStart + match[1]!.length;
    const end = start + match[0].length;
    const active = touchesSelection(selectionRanges, start, end);
    specs.push(
      { from: start, to: labelStart, deco: markerDeco(active) },
      { from: labelStart, to: labelEnd, deco: imageLabelDeco },
      { from: labelEnd, to: end, deco: markerDeco(active) },
    );
  }

  LINK_RE.lastIndex = 0;
  while ((match = LINK_RE.exec(lineText)) !== null) {
    const start = lineFrom + match.index;
    const labelStart = start + 1;
    const labelEnd = labelStart + match[1]!.length;
    const end = start + match[0].length;
    const active = touchesSelection(selectionRanges, start, end);
    specs.push(
      { from: start, to: labelStart, deco: markerDeco(active) },
      { from: labelStart, to: labelEnd, deco: linkLabelDeco },
      { from: labelEnd, to: end, deco: markerDeco(active) },
    );
  }

  RUBY_RE.lastIndex = 0;
  while ((match = RUBY_RE.exec(lineText)) !== null) {
    const start = lineFrom + match.index;
    const baseStart = start + 1;
    const baseEnd = baseStart + match[1]!.length;
    const romajiStart = baseEnd + 1;
    const romajiEnd = romajiStart + match[2]!.length;
    const end = romajiEnd + 1;
    const active = touchesSelection(selectionRanges, start, end);
    specs.push(
      { from: start, to: baseStart, deco: markerDeco(active) },
      { from: baseEnd, to: romajiStart, deco: markerDeco(active) },
      { from: romajiEnd, to: end, deco: markerDeco(active) },
    );
    if (romajiEnd > romajiStart) {
      specs.push({ from: romajiStart, to: romajiEnd, deco: romajiTextDeco });
    }
  }

  return specs;
}

interface FenceRange {
  from: number;
  to: number;
  openLine: number;
  closeLine: number;
}

function collectFences(view: EditorView): FenceRange[] {
  const fences: FenceRange[] = [];
  const tree = syntaxTree(view.state);
  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter: (node) => {
        if (node.name !== "FencedCode") {
          return;
        }
        fences.push({
          from: node.from,
          to: node.to,
          openLine: view.state.doc.lineAt(node.from).number,
          closeLine: view.state.doc.lineAt(node.to).number,
        });
        return false;
      },
    });
  }
  return fences;
}

function buildDecorations(view: EditorView): DecorationSet {
  const specs: DecoSpec[] = [];
  const selectionRanges = view.state.selection.ranges;
  const fences = collectFences(view);

  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = view.state.doc.lineAt(pos);
      const fence = fences.find(
        (candidate) => line.from >= candidate.from && line.from <= candidate.to,
      );
      if (fence !== undefined) {
        let deco = codeBlockDecos.plain;
        if (line.number === fence.openLine && line.number === fence.closeLine) {
          deco = codeBlockDecos.solo;
        } else if (line.number === fence.openLine) {
          deco = codeBlockDecos.start;
        } else if (line.number === fence.closeLine) {
          deco = codeBlockDecos.end;
        }
        specs.push({ from: line.from, to: line.from, deco });
      } else {
        specs.push(
          ...collectLineSpecs(line.from, line.to, line.text, selectionRanges),
        );
      }
      pos = line.to + 1;
    }
  }

  specs.sort((a, b) => a.from - b.from || a.to - b.to);

  const builder = new RangeSetBuilder<Decoration>();
  for (const spec of specs) {
    builder.add(spec.from, spec.to, spec.deco);
  }
  return builder.finish();
}

export const markdownDecorations = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    private pointerSelecting = false;
    private needsRebuild = false;

    private readonly view: EditorView;

    private readonly onMouseDown = () => {
      this.pointerSelecting = true;
    };

    private readonly onSelectSettled = () => {
      if (!this.pointerSelecting) {
        return;
      }
      this.pointerSelecting = false;
      this.needsRebuild = true;
      this.view.dispatch({});
    };

    constructor(view: EditorView) {
      this.view = view;
      this.decorations = buildDecorations(view);
      view.dom.addEventListener("mousedown", this.onMouseDown, true);
      document.addEventListener("mouseup", this.onSelectSettled);
      window.addEventListener("blur", this.onSelectSettled);
    }

    update(update: ViewUpdate): void {
      const rebuild = this.needsRebuild;
      this.needsRebuild = false;
      if (update.docChanged || update.viewportChanged || rebuild) {
        this.decorations = buildDecorations(update.view);
        return;
      }
      if (!update.selectionSet) {
        return;
      }
      // Revealing/hiding markers mid-selection reflows the text under the
      // pointer (a hidden image embed is 25+ chars), so the range you get
      // isn't the one you aimed at. Keep decorations frozen until the
      // selection settles, then rebuild once.
      const vimVisual = getCM(update.view)?.state.vim?.visualMode === true;
      if (this.pointerSelecting || vimVisual) {
        return;
      }
      this.decorations = buildDecorations(update.view);
    }

    destroy(): void {
      this.view.dom.removeEventListener("mousedown", this.onMouseDown, true);
      document.removeEventListener("mouseup", this.onSelectSettled);
      window.removeEventListener("blur", this.onSelectSettled);
    }
  },
  {
    decorations: (instance) => instance.decorations,
  },
);
