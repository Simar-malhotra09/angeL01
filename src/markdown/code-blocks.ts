import { escapeHtml } from "./markdown-to-html";
import { CODE_FENCE_RE } from "./code-fences";
export { maskCodeFences } from "./code-fences";

export interface CodeBlockSnippet {
  token: string;
  lang: string;
  src: string;
}

export interface ExtractedCodeBlocks {
  template: string;
  blocks: CodeBlockSnippet[];
}

// Mirrors the typst FENCED_RE shape, but matches any language. Extraction must
// run before typst extraction so `$`/`$$` inside code stays literal, and must
// leave ```typst fences in place for the typst pipeline. Line-anchored like the
// markdown parser: the fence line may be indented up to 3 spaces, the info
// string is one whitespace-free token, and trailing spaces after it are fine.
export function extractCodeBlocks(doc: string): ExtractedCodeBlocks {
  const blocks: CodeBlockSnippet[] = [];
  let nextId = 0;
  CODE_FENCE_RE.lastIndex = 0;
  const template = doc.replace(CODE_FENCE_RE, (full, lang: string, src: string) => {
    if (lang === "typst") {
      return full;
    }
    const token = `@cc${nextId}@`;
    nextId += 1;
    blocks.push({ token, lang, src: src.replace(/\n$/, "") });
    return `\n${token}\n`;
  });
  return { template, blocks };
}

function codeBlockHtml(block: CodeBlockSnippet, inner?: string): string {
  const langClass = block.lang !== "" ? ` class="language-${block.lang}"` : "";
  return `<pre class="code-block"><code${langClass}>${inner ?? escapeHtml(block.src)}</code></pre>`;
}

export function substituteCodeBlocks(
  html: string,
  blocks: readonly CodeBlockSnippet[],
  highlighted?: ReadonlyMap<string, string>,
): string {
  let result = html;
  for (const block of blocks) {
    const pre = codeBlockHtml(block, highlighted?.get(block.token));
    result = result.replace(`<p>${block.token}</p>`, pre);
    result = result.replaceAll(block.token, pre);
  }
  return result;
}
