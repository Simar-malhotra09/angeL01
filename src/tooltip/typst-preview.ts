import {
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension,
  type EditorState,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
} from "@codemirror/view";
import {
  findTypstMarkers,
  type TypstMarker,
  type TypstSnippetMode,
} from "../typst/extract";
import { fetchTypstHtml } from "../typst/client";
import {
  TYPST_PAGE_PREAMBLE,
  type TypstDiagnostic,
} from "../typst/diagnostics";
import {
  getPersistedPreview,
  putPersistedPreview,
  type CachedPreview,
} from "../typst/preview-cache";

interface PreviewState {
  readonly keys: ReadonlySet<string>;
  readonly seq: number;
}

type PreviewEntry = CachedPreview;

const previewCache = new Map<string, PreviewEntry>();
const pending = new Map<string, Promise<PreviewEntry>>();
const mathmlStyles = new Map<string, HTMLStyleElement>();

function cacheKey(mode: TypstSnippetMode, src: string): string {
  return `${mode}:${src}`;
}

// Key for the cache that survives reloads. Include the renderer version and
// preamble so stale MathML invalidates when its wrapping source changes.
function persistKey(key: string): string {
  return `mathml-0.15:${TYPST_PAGE_PREAMBLE}${key}`;
}

function installMathmlStyles(css: string): void {
  if (mathmlStyles.has(css)) {
    return;
  }
  const style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);
  mathmlStyles.set(css, style);
}

async function compileSnippet(
  src: string,
  mode: TypstSnippetMode,
): Promise<PreviewEntry> {
  const key = cacheKey(mode, src);
  const cached = previewCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const inFlight = pending.get(key);
  if (inFlight !== undefined) {
    return inFlight;
  }
  const job = (async (): Promise<PreviewEntry> => {
    try {
      const persisted = await getPersistedPreview(persistKey(key));
      if (persisted !== null) {
        previewCache.set(key, persisted);
        return persisted;
      }
    } catch {
      // indexeddb unavailable (e.g. private mode) — just compile instead
    }
    const result = await fetchTypstHtml(src, mode);
    const entry: PreviewEntry = {
      ok: result.ok,
      body: result.body,
      css: result.css,
      at: result.at,
      ...(result.diagnostics !== undefined
        ? { diagnostics: result.diagnostics }
        : {}),
    };
    previewCache.set(key, entry);
    // network failures are transient — don't freeze them into the stored cache
    if (!result.network) {
      void putPersistedPreview(persistKey(key), entry).catch(() => {});
    }
    return entry;
  })();
  pending.set(key, job);
  try {
    return await job;
  } finally {
    pending.delete(key);
  }
}

export const setTypstPreviewsEffect = StateEffect.define<ReadonlySet<string>>();
interface TypstEditChange {
  readonly from: number;
  readonly editing: boolean;
}

const setTypstEditEffect = StateEffect.define<TypstEditChange>();

const editingTypstField = StateField.define<ReadonlySet<number>>({
  create() {
    return new Set<number>();
  },
  update(value, tr) {
    const mapped = new Set<number>();
    for (const from of value) {
      mapped.add(tr.changes.mapPos(from, -1));
    }
    for (const effect of tr.effects) {
      if (effect.is(setTypstEditEffect)) {
        if (effect.value.editing) {
          mapped.add(effect.value.from);
        } else {
          mapped.delete(effect.value.from);
        }
      }
    }
    return mapped;
  },
});

export const previewKeysField = StateField.define<PreviewState>({
  create() {
    return { keys: new Set<string>(), seq: 0 };
  },
  update(state, tr) {
    let next = state;
    for (const effect of tr.effects) {
      if (effect.is(setTypstPreviewsEffect)) {
        next = { keys: effect.value, seq: next.seq };
      }
    }
    if (tr.docChanged) {
      next = {
        keys: currentTypstKeys(tr.newDoc.toString()),
        seq: next.seq + 1,
      };
    }
    return next;
  },
});

function appendDiagnostic(
  tip: HTMLElement,
  diagnostic: TypstDiagnostic,
  srcLines: readonly string[],
): void {
  const block = document.createElement("div");
  block.className = "cm-typst-diag";

  const message = document.createElement("div");
  message.className = "cm-typst-diag-msg";
  message.textContent = `${diagnostic.severity}: ${diagnostic.message}`;
  block.appendChild(message);

  if (diagnostic.line !== null) {
    const where = document.createElement("div");
    where.className = "cm-typst-diag-loc";
    where.textContent =
      diagnostic.column !== null
        ? `line ${diagnostic.line}, column ${diagnostic.column} of your snippet`
        : `line ${diagnostic.line} of your snippet`;
    block.appendChild(where);

    const text = srcLines[diagnostic.line - 1];
    if (text !== undefined) {
      const pre = document.createElement("pre");
      pre.className = "cm-typst-diag-src";
      pre.textContent = text;
      if (diagnostic.column !== null) {
        const caretCount =
          diagnostic.length !== null && diagnostic.length > 0
            ? diagnostic.length
            : 1;
        const caret = document.createElement("span");
        caret.className = "cm-typst-diag-caret";
        caret.textContent = `\n${" ".repeat(Math.max(diagnostic.column - 1, 0))}${"^".repeat(caretCount)}`;
        pre.appendChild(caret);
      }
      block.appendChild(pre);
    }
  }

  for (const hint of diagnostic.hints) {
    const hintEl = document.createElement("div");
    hintEl.className = "cm-typst-diag-hint";
    hintEl.textContent = `hint: ${hint}`;
    block.appendChild(hintEl);
  }

  tip.appendChild(block);
}

function renderPreview(
  holder: HTMLElement,
  entry: PreviewEntry,
  marker: TypstMarker,
): void {
  holder.textContent = "";
  holder.classList.toggle("cm-typst-preview-has-error", !entry.ok);
  if (entry.ok) {
    installMathmlStyles(entry.css);
    holder.innerHTML = entry.body;
    return;
  }
  if (entry.diagnostics !== undefined && entry.diagnostics.length > 0) {
    for (const diagnostic of entry.diagnostics) {
      appendDiagnostic(holder, diagnostic, marker.src.split("\n"));
    }
    return;
  }
  const error = document.createElement("pre");
  error.className = "cm-typst-preview-error";
  error.textContent = entry.body;
  holder.appendChild(error);
}

function toggleEdit(view: EditorView, marker: TypstMarker, editing: boolean): void {
  const effects = [
    setTypstEditEffect.of({ from: marker.markFrom, editing }),
  ];
  view.dispatch({
    effects,
    selection: { anchor: editing ? marker.srcFrom : marker.markTo },
  });
  view.focus();
}

class TypstEditButton extends WidgetType {
  constructor(
    private readonly marker: TypstMarker,
    private readonly editing: boolean,
  ) {
    super();
  }

  override eq(other: TypstEditButton): boolean {
    return (
      other.marker.key === this.marker.key &&
      other.marker.markFrom === this.marker.markFrom &&
      other.editing === this.editing
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cm-typst-edit-button";
    button.textContent = this.editing ? "Preview" : "Edit";
    button.setAttribute(
      "aria-label",
      this.editing ? "Preview Typst equation" : "Edit Typst equation",
    );
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () =>
      toggleEdit(view, this.marker, !this.editing),
    );
    return button;
  }

  override ignoreEvent(): boolean {
    return false;
  }
}

class TypstArtifactWidget extends WidgetType {
  constructor(private readonly marker: TypstMarker) {
    super();
  }

  override eq(other: TypstArtifactWidget): boolean {
    return (
      other.marker.key === this.marker.key &&
      other.marker.markFrom === this.marker.markFrom
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement(
      this.marker.mode === "inline" ? "span" : "div",
    );
    wrapper.className = `cm-typst-artifact cm-typst-artifact-${this.marker.mode}`;

    const artifact = document.createElement("span");
    artifact.className = "cm-typst-artifact-content";
    wrapper.appendChild(artifact);

    const button = document.createElement("button");
    button.type = "button";
    button.className = "cm-typst-edit-button";
    button.textContent = "Edit";
    button.setAttribute("aria-label", "Edit Typst equation");
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => toggleEdit(view, this.marker, true));
    wrapper.appendChild(button);

    const key = this.marker.key;
    const cached = previewCache.get(key);
    if (cached !== undefined) {
      renderPreview(artifact, cached, this.marker);
    } else {
      artifact.textContent = "Rendering…";
      void compileSnippet(this.marker.src, this.marker.mode).then((entry) => {
        if (wrapper.isConnected) {
          renderPreview(artifact, entry, this.marker);
        }
      });
    }
    return wrapper;
  }

  override ignoreEvent(): boolean {
    return false;
  }
}

function buildPreviewDecorations(state: EditorState): DecorationSet {
  const { keys } = state.field(previewKeysField);
  if (keys.size === 0) {
    return Decoration.none;
  }
  const editing = state.field(editingTypstField);
  const markers = findTypstMarkers(state.doc.toString());
  const builder = new RangeSetBuilder<Decoration>();
  for (const marker of markers) {
    if (keys.has(marker.key)) {
      if (editing.has(marker.markFrom)) {
        builder.add(
          marker.markTo,
          marker.markTo,
          Decoration.widget({
            widget: new TypstEditButton(marker, true),
            side: 1,
          }),
        );
      } else {
        builder.add(
          marker.markFrom,
          marker.markTo,
          Decoration.replace({
            widget: new TypstArtifactWidget(marker),
            block: marker.mode !== "inline",
          }),
        );
      }
    }
  }
  return builder.finish();
}

export const typstPreviewDecorations = EditorView.decorations.compute(
  [previewKeysField, editingTypstField],
  (state) => buildPreviewDecorations(state),
);

export function setTypstPreviews(
  view: EditorView,
  keys: ReadonlySet<string>,
): void {
  view.dispatch({ effects: setTypstPreviewsEffect.of(keys) });
}

export function currentTypstKeys(docText: string): Set<string> {
  const keys = new Set<string>();
  for (const marker of findTypstMarkers(docText)) {
    keys.add(marker.key);
  }
  return keys;
}

export function renderedTypstMarkers(state: EditorState): TypstMarker[] {
  const { keys } = state.field(previewKeysField);
  const editing = state.field(editingTypstField);
  return findTypstMarkers(state.doc.toString()).filter(
    (marker) => keys.has(marker.key) && !editing.has(marker.markFrom),
  );
}

const typstPreviewTheme: Extension = EditorView.baseTheme({
  ".cm-typst-artifact": { verticalAlign: "middle" },
  ".cm-typst-artifact-inline": {
    display: "inline-flex",
    alignItems: "center",
    gap: "4px",
  },
  ".cm-typst-artifact-display": {
    display: "flex",
    alignItems: "flex-start",
    gap: "8px",
    margin: "0.25em 0",
  },
  ".cm-typst-artifact-doc": { display: "block", margin: "0.25em 0" },
  ".cm-typst-artifact-content": { display: "inline-block" },
  ".cm-typst-artifact-display .cm-typst-artifact-content": {
    flex: "1",
    minWidth: "0",
  },
  ".cm-typst-edit-button": {
    margin: "0 0 0 4px",
    padding: "1px 5px",
    border: "1px solid #c8c2b5",
    borderRadius: "4px",
    background: "#faf8f4",
    color: "#6f6a5e",
    font: '11px ui-monospace, "SF Mono", Menlo, monospace',
    lineHeight: "1.4",
    cursor: "pointer",
    verticalAlign: "middle",
  },
  ".cm-typst-edit-button:hover": {
    color: "#2b2822",
    borderColor: "#8a8578",
  },
  ".cm-typst-preview-error": {
    margin: "0",
    color: "#b5624a",
    fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace',
    fontSize: "11px",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    maxWidth: "380px",
  },
  ".cm-typst-preview-has-error": { color: "#a03c28" },
  ".cm-typst-diag": {
    maxWidth: "420px",
    fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace',
    fontSize: "11px",
    color: "#2b2822",
    whiteSpace: "normal",
  },
  ".cm-typst-diag + .cm-typst-diag": {
    marginTop: "8px",
    paddingTop: "6px",
    borderTop: "1px solid #e3ded2",
  },
  ".cm-typst-diag-msg": {
    color: "#a03c28",
    fontWeight: "600",
    whiteSpace: "pre-wrap",
  },
  ".cm-typst-diag-loc": {
    marginTop: "2px",
    color: "#6f6a5e",
  },
  ".cm-typst-diag-src": {
    margin: "4px 0 0",
    padding: "4px 6px",
    background: "#f1ede2",
    borderRadius: "3px",
    fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace',
    fontSize: "11px",
    whiteSpace: "pre",
    overflowX: "auto",
  },
  ".cm-typst-diag-caret": {
    color: "#a03c28",
    fontWeight: "600",
  },
  ".cm-typst-diag-hint": {
    marginTop: "3px",
    color: "#6f6a5e",
    whiteSpace: "pre-wrap",
  },
});

export const typstPreviewExtension: Extension = [
  previewKeysField,
  editingTypstField,
  typstPreviewTheme,
  typstPreviewDecorations,
];
