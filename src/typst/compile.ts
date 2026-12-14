import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { TypstSnippetMode } from "./extract";
import {
  TYPST_PAGE_PREAMBLE,
  formatTypstDiagnostics,
  parseTypstDiagnostics,
  typstEquationPrefix,
  type TypstDiagnostic,
} from "./diagnostics";

export interface TypstCompileOk {
  ok: true;
  html: string;
  css: string;
}

export interface TypstCompileErr {
  ok: false;
  detail: string;
  diagnostics: TypstDiagnostic[];
}

export type TypstCompileResult = TypstCompileOk | TypstCompileErr;

const CACHE_DIR = join(import.meta.dir, "..", "..", ".typst-cache");
const MAX_SNIPPET_BYTES = 10_000;

// The dev server is not always started from a login shell, so PATH can be
// missing entries like ~/.nix-profile/bin that the user's terminal has.
// Resolve the typst binary once, checking PATH first and then the locations
// typst normally lands via nix, homebrew, or cargo.
let typstBin: string | null | undefined;

export function resolveTypstBin(): string | null {
  if (typstBin !== undefined) return typstBin;
  const home = process.env.HOME ?? "";
  const candidates = [
    ...(home ? [join(home, ".nix-profile/bin/typst"), join(home, ".cargo/bin/typst")] : []),
    "/nix/var/nix/profiles/default/bin/typst",
    "/opt/homebrew/bin/typst",
    "/usr/local/bin/typst",
  ];
  typstBin = Bun.which("typst") ?? candidates.find((p) => existsSync(p)) ?? null;
  return typstBin;
}

const PAGE_PREAMBLE = TYPST_PAGE_PREAMBLE;

export function buildTypstSource(src: string, mode: TypstSnippetMode): string {
  const prefix = typstEquationPrefix(mode);
  if (prefix !== null) {
    return `${PAGE_PREAMBLE}${prefix}${src.trim()}$)`;
  }
  return `${PAGE_PREAMBLE}${src}`;
}

interface TypstHtmlParts {
  html: string;
  css: string;
}

function extractHtmlParts(
  document: string,
  mode: TypstSnippetMode,
): TypstHtmlParts | null {
  const head = /<head[^>]*>([\s\S]*?)<\/head>/i.exec(document)?.[1];
  const body = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(document)?.[1];
  if (head === undefined || body === undefined) {
    return null;
  }
  const styles = Array.from(
    head.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi),
    (match) => match[1] ?? "",
  );
  const html =
    mode === "inline"
      ? body.replace(/^\s*<p>([\s\S]*)<\/p>\s*$/, "$1")
      : body;
  return { html, css: styles.join("\n") };
}

export async function compileTypst(
  src: string,
  mode: TypstSnippetMode,
): Promise<TypstCompileResult> {
  if (src.trim().length === 0) {
    return { ok: false, detail: "empty snippet", diagnostics: [] };
  }
  if (Buffer.byteLength(src, "utf8") > MAX_SNIPPET_BYTES) {
    return { ok: false, detail: "snippet too large", diagnostics: [] };
  }

  const hash = createHash("sha256")
    .update(mode)
    .update("\0")
    .update(PAGE_PREAMBLE)
    .update("\0")
    .update(src)
    .digest("hex");
  const htmlPath = join(CACHE_DIR, `${hash}.html`);
  if (existsSync(htmlPath)) {
    const cached = extractHtmlParts(readFileSync(htmlPath, "utf8"), mode);
    if (cached !== null) {
      return { ok: true, ...cached };
    }
    unlinkSync(htmlPath);
  }

  mkdirSync(CACHE_DIR, { recursive: true });
  const typPath = join(CACHE_DIR, `${hash}.typ`);
  writeFileSync(typPath, buildTypstSource(src, mode));

  const bin = resolveTypstBin();
  if (bin === null) {
    unlinkSync(typPath);
    return {
      ok: false,
      detail: "the typst command isn't installed or can't be found — install it (e.g. brew install typst) and reload",
      diagnostics: [],
    };
  }

  const proc = Bun.spawn(
    [
      bin,
      "compile",
      "--format",
      "html",
      "--features",
      "html",
      "--diagnostic-format",
      "human",
      typPath,
      htmlPath,
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [exitCode, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stderr).text(),
  ]);

  if (exitCode !== 0 || !existsSync(htmlPath)) {
    unlinkSync(typPath);
    const diagnostics = parseTypstDiagnostics(stderr, src, mode);
    const errorsOnly = diagnostics.filter(
      (diagnostic) => diagnostic.severity === "error",
    );
    if (errorsOnly.length > 0) {
      return {
        ok: false,
        detail: formatTypstDiagnostics(errorsOnly, src),
        diagnostics: errorsOnly,
      };
    }
    const detail = stderr.trim().replaceAll(typPath, "snippet");
    return {
      ok: false,
      detail: detail.length > 0 ? detail : `typst exited with code ${exitCode}`,
      diagnostics: [],
    };
  }

  unlinkSync(typPath);
  const parts = extractHtmlParts(readFileSync(htmlPath, "utf8"), mode);
  if (parts === null) {
    return {
      ok: false,
      detail: "Typst HTML output was missing a head or body element",
      diagnostics: [],
    };
  }
  return { ok: true, ...parts };
}
