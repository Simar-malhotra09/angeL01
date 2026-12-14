export const CODE_FENCE_RE = /^ {0,3}```([^\s`]*)[^\S\n]*\r?\n([\s\S]*?)^ {0,3}```[^\S\n]*$/gm;

export function maskCodeFences(doc: string): string {
  CODE_FENCE_RE.lastIndex = 0;
  return doc.replace(CODE_FENCE_RE, (full) => full.replace(/[^\n]/g, " "));
}
